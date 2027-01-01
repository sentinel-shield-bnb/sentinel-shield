// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {IMoolahMin, MarketParams} from "./interfaces/IMoolahMin.sol";
import {IVToken, IVenusComptroller, IVenusOracle} from "./interfaces/IVenusMin.sol";

/// @title VenusAdapter
/// @notice Lets ShieldVault, which was written for Lista's Moolah, pay a loan on Venus: it answers Moolah's questions with
/// what Venus says and passes the repayment on. So the vaults that stand behind a Venus loan are the same code, already
/// verified and used, that stands behind the ones on Lista.
/// @dev A "market" here is a pair: what is owed (a vToken whose underlying is the loan token) and what backs it. Its id is
/// the hash of its MarketParams, as in Moolah, with the two vTokens in the places of the oracle and the rate model. The pairs
/// are fixed when this is deployed. Nobody owns this contract, nothing in it can be changed, and it holds no money between
/// calls.
contract VenusAdapter is IMoolahMin {
    using SafeERC20 for IERC20;

    /// @dev Debt is handed out as shares at a fixed rate, so that what a vault works out from them is the exact debt.
    uint256 internal constant SHARES_PER_ASSET = 1e6;

    IVenusComptroller public immutable COMPTROLLER;

    mapping(bytes32 => MarketParams) internal _params;
    bytes32[] internal _ids;

    error UnknownMarket();
    error ExactlyOneAmount();
    /// @notice Venus said no with a number instead of a revert.
    error VenusRefused(uint256 code);

    /// @param debts The vTokens that can be owed.
    /// @param collaterals The vTokens that can back them. The zero address stands for everything that an account has in Venus.
    constructor(IVenusComptroller comptroller, IVToken[] memory debts, IVToken[] memory collaterals) {
        COMPTROLLER = comptroller;
        for (uint256 i; i < debts.length; ++i) {
            address loanToken = debts[i].underlying();
            for (uint256 j; j < collaterals.length; ++j) {
                address v = address(collaterals[j]);
                MarketParams memory p =
                    MarketParams(loanToken, v == address(0) ? address(0) : collaterals[j].underlying(), address(debts[i]), v, 0);
                bytes32 id = keccak256(abi.encode(p));
                _params[id] = p;
                _ids.push(id);
            }
        }
    }

    /// @notice The markets there are: for each debt, each of the collaterals.
    function ids() external view returns (bytes32[] memory) {
        return _ids;
    }

    // ----- what ShieldVault asks

    /// @inheritdoc IMoolahMin
    function idToMarketParams(bytes32 id)
        external
        view
        returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)
    {
        MarketParams memory p = _params[id];
        return (p.loanToken, p.collateralToken, p.oracle, p.irm, p.lltv);
    }

    /// @notice What `user` owes, as shares, and what they have of that collateral, in units of its token. For the whole
    /// account, the worth of all of it in USD, with 18 decimals.
    function position(bytes32 id, address user)
        external
        view
        returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)
    {
        MarketParams memory p = _known(id);
        uint256 has;
        if (p.irm == address(0)) (has,,) = account(user);
        else has = _supplied(IVToken(p.irm), user);
        return (0, _toUint128(IVToken(p.oracle).borrowBalanceStored(user) * SHARES_PER_ASSET), _toUint128(has));
    }

    /// @notice What is lent in that market: the first number is what is in it, lent or not.
    function market(bytes32 id) external view returns (uint128, uint128, uint128, uint128, uint128, uint128) {
        IVToken v = IVToken(_known(id).oracle);
        uint256 lent = v.totalBorrows();
        uint128 all = _toUint128(v.getCash() + lent);
        return (all, all, _toUint128(lent), _toUint128(lent * SHARES_PER_ASSET), uint128(block.timestamp), 0);
    }

    function brokers(bytes32) external pure returns (address) {
        return address(0);
    }

    /// @notice Venus keeps loans of any size.
    function minLoan(MarketParams memory) external pure returns (uint256) {
        return 0;
    }

    function accrueInterest(MarketParams memory marketParams) external {
        _accept(IVToken(_checked(marketParams)).accrueInterest());
    }

    /// @notice Repays `assets`, or the debt of `shares`, of what `onBehalf` owes. It is pulled from the caller, and what Venus
    /// doesn't take goes back to them.
    function repay(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, bytes calldata)
        external
        returns (uint256 assetsRepaid, uint256 sharesRepaid)
    {
        IVToken v = IVToken(_checked(marketParams));
        if ((assets == 0) == (shares == 0)) revert ExactlyOneAmount();
        uint256 n = assets != 0 ? assets : shares / SHARES_PER_ASSET;

        IERC20 token = IERC20(marketParams.loanToken);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), n);
        token.forceApprove(address(v), n);
        _accept(v.repayBorrowBehalf(onBehalf, n));
        token.forceApprove(address(v), 0);
        uint256 left = token.balanceOf(address(this)) - before;
        if (left != 0) token.safeTransfer(msg.sender, left);

        assetsRepaid = n - left;
        sharesRepaid = assetsRepaid * SHARES_PER_ASSET;
    }

    // ----- what the page and the agent ask besides

    /// @notice An account as Venus judges it, in USD with 18 decimals: what its collateral is worth, how much of that it may owe
    /// before it can be liquidated, and what it owes, in all of its markets.
    /// @dev It is with the interest up to the last time each market accrued it, which is what Venus goes by too.
    function account(address user) public view returns (uint256 collateral, uint256 limit, uint256 owed) {
        IVenusOracle oracle = COMPTROLLER.oracle();
        IVToken[] memory l = COMPTROLLER.getAssetsIn(user);
        for (uint256 i; i < l.length; ++i) {
            uint256 price = oracle.getUnderlyingPrice(l[i]);
            collateral += _supplied(l[i], user) * price / 1e18;
            owed += l[i].borrowBalanceStored(user) * price / 1e18;
        }
        (uint256 code, uint256 over, uint256 under) = COMPTROLLER.getAccountLiquidity(user);
        _accept(code);
        limit = owed + over > under ? owed + over - under : 0;
    }

    /// @notice How much can be borrowed against that collateral and how much can be owed before it is liquidated, both of 1e18.
    function factors(bytes32 id) external view returns (uint256 collateralFactor, uint256 liquidationThreshold) {
        (, collateralFactor,, liquidationThreshold) = COMPTROLLER.markets(_known(id).irm);
    }

    /// @notice The collateral's price in the loan token, as Moolah's `getPrice` gives it: with 36 decimals, plus the loan
    /// token's and minus the collateral's. For the whole account, the price of a dollar.
    function getPrice(MarketParams memory marketParams) external view returns (uint256) {
        IVToken debtMarket = IVToken(_checked(marketParams));
        IVenusOracle oracle = COMPTROLLER.oracle();
        uint256 price = marketParams.irm == address(0) ? 1e18 : oracle.getUnderlyingPrice(IVToken(marketParams.irm));
        return price * 1e36 / oracle.getUnderlyingPrice(debtMarket);
    }

    // ----- inside

    function _known(bytes32 id) internal view returns (MarketParams memory p) {
        p = _params[id];
        if (p.loanToken == address(0)) revert UnknownMarket();
    }

    /// @dev The vToken of the debt, if those are the parameters of one of the markets here.
    function _checked(MarketParams memory p) internal view returns (address) {
        return _known(keccak256(abi.encode(p))).oracle;
    }

    function _supplied(IVToken v, address user) internal view returns (uint256) {
        return v.balanceOf(user) * v.exchangeRateStored() / 1e18;
    }

    function _accept(uint256 code) internal pure {
        if (code != 0) revert VenusRefused(code);
    }

    function _toUint128(uint256 x) internal pure returns (uint128) {
        require(x <= type(uint128).max);
        return uint128(x);
    }
}
