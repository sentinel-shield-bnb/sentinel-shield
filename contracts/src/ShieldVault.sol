// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IMoolahMin, MarketParams} from "./interfaces/IMoolahMin.sol";

/// @title ShieldVault
/// @notice Holds the money that defends one loan on Lista Lending (Moolah) and can spend it on
/// exactly two things: repaying that borrower's debt in that market, or sending it back to the owner.
/// @dev Shield's agent withdraws from its NEAR Intents confidential balance straight to this address,
/// which is the only destination its owner-signed policy allows. Anyone may then call `defend`: the
/// funds can only reduce the borrower's debt. Repaying needs no authorization from the borrower and
/// keeps working while Lista's market switch has the collateral stock closed, which is when
/// borrowing, withdrawing collateral and liquidating are frozen.
/// The vault is immutable and has no admin, and it holds no permission over the position, so it
/// can never borrow or withdraw collateral.
contract ShieldVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Moolah's virtual shares and assets (as in Morpho Blue's SharesMathLib).
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;

    /// @notice Extra loan-token units kept above Moolah's minimum loan after a partial repayment,
    /// so share rounding can never leave the remaining debt a unit short of it.
    uint256 public constant MIN_LOAN_MARGIN = 2;

    IMoolahMin public immutable MOOLAH;
    bytes32 public immutable MARKET_ID;
    address public immutable BORROWER;
    address public immutable OWNER;
    address public immutable LOAN_TOKEN;
    address public immutable COLLATERAL_TOKEN;
    address internal immutable ORACLE;
    address internal immutable IRM;
    uint256 internal immutable LLTV;

    /// @notice A repayment made from this vault. Debts are in loan-token units, rounded up.
    event Defended(address indexed caller, uint256 assets, uint256 shares, uint256 debtBefore, uint256 debtAfter);
    /// @notice Tokens sent back to the owner.
    event Withdrawn(address indexed token, uint256 amount);

    error ZeroAddress();
    error UnknownMarket();
    error MarketHasBroker();
    error NoDebt();
    error NoFunds();
    /// @notice The funds cannot repay the whole debt, and repaying part of it would leave less
    /// than Moolah's minimum loan.
    error NotEnoughToRepay(uint256 available, uint256 debt, uint256 minLoan);
    error OnlyOwner();

    constructor(IMoolahMin moolah, bytes32 marketId, address borrower, address owner) {
        if (address(moolah) == address(0) || borrower == address(0) || owner == address(0)) revert ZeroAddress();
        (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) =
            moolah.idToMarketParams(marketId);
        if (loanToken == address(0)) revert UnknownMarket();
        if (keccak256(abi.encode(MarketParams(loanToken, collateralToken, oracle, irm, lltv))) != marketId) {
            revert UnknownMarket();
        }
        // On a market with a broker, only the broker may repay.
        if (moolah.brokers(marketId) != address(0)) revert MarketHasBroker();

        MOOLAH = moolah;
        MARKET_ID = marketId;
        BORROWER = borrower;
        OWNER = owner;
        LOAN_TOKEN = loanToken;
        COLLATERAL_TOKEN = collateralToken;
        ORACLE = oracle;
        IRM = irm;
        LLTV = lltv;
    }

    /// @notice The market this vault defends.
    function marketParams() public view returns (MarketParams memory) {
        return MarketParams(LOAN_TOKEN, COLLATERAL_TOKEN, ORACLE, IRM, LLTV);
    }

    /// @notice The borrower's debt as of the market's last interest accrual, rounded up.
    function debt() external view returns (uint256) {
        (, uint128 shares,) = MOOLAH.position(MARKET_ID, BORROWER);
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = MOOLAH.market(MARKET_ID);
        return _toAssetsUp(shares, totalBorrowAssets, totalBorrowShares);
    }

    /// @notice Repays as much of the borrower's debt as the vault's balance and `maxAssets` allow.
    /// When the funds cover the whole debt it repays it all and the rest stays for the owner. When
    /// they do not, it repays a part, never so much that the remaining debt falls below Moolah's
    /// minimum loan.
    /// @param maxAssets Most loan-token units to spend; `type(uint256).max` for the whole balance.
    /// @return repaid Loan-token units repaid.
    function defend(uint256 maxAssets) external nonReentrant returns (uint256 repaid) {
        MarketParams memory params = marketParams();
        MOOLAH.accrueInterest(params);

        (, uint128 shares,) = MOOLAH.position(MARKET_ID, BORROWER);
        if (shares == 0) revert NoDebt();
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = MOOLAH.market(MARKET_ID);
        uint256 debtBefore = _toAssetsUp(shares, totalBorrowAssets, totalBorrowShares);

        IERC20 loan = IERC20(LOAN_TOKEN);
        uint256 available = loan.balanceOf(address(this));
        if (maxAssets < available) available = maxAssets;
        if (available == 0) revert NoFunds();

        uint256 sharesRepaid;
        if (available >= debtBefore) {
            // Whole debt, by shares, so no dust is left. Moolah pulls exactly `debtBefore`.
            loan.forceApprove(address(MOOLAH), debtBefore);
            (repaid, sharesRepaid) = MOOLAH.repay(params, 0, shares, BORROWER, "");
        } else {
            uint256 minLoan = MOOLAH.minLoan(params);
            uint256 floor = minLoan + MIN_LOAN_MARGIN;
            uint256 debtDown = _toAssetsDown(shares, totalBorrowAssets, totalBorrowShares);
            uint256 maxPartial = debtDown > floor ? debtDown - floor : 0;
            uint256 amount = available < maxPartial ? available : maxPartial;
            if (amount == 0) revert NotEnoughToRepay(available, debtBefore, minLoan);
            loan.forceApprove(address(MOOLAH), amount);
            (repaid, sharesRepaid) = MOOLAH.repay(params, amount, 0, BORROWER, "");
        }
        loan.forceApprove(address(MOOLAH), 0);

        (, uint128 sharesAfter,) = MOOLAH.position(MARKET_ID, BORROWER);
        (,, totalBorrowAssets, totalBorrowShares,,) = MOOLAH.market(MARKET_ID);
        emit Defended(msg.sender, repaid, sharesRepaid, debtBefore, _toAssetsUp(sharesAfter, totalBorrowAssets, totalBorrowShares));
    }

    /// @notice Sends the vault's whole balance of `token` to the owner. Only the owner may call it,
    /// so nobody can pull the money away from a defense that is about to happen.
    function withdraw(address token) external nonReentrant returns (uint256 amount) {
        if (msg.sender != OWNER) revert OnlyOwner();
        amount = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransfer(OWNER, amount);
        emit Withdrawn(token, amount);
    }

    function _toAssetsUp(uint256 shares, uint256 totalAssets, uint256 totalShares) internal pure returns (uint256) {
        uint256 d = totalShares + VIRTUAL_SHARES;
        return (shares * (totalAssets + VIRTUAL_ASSETS) + (d - 1)) / d;
    }

    function _toAssetsDown(uint256 shares, uint256 totalAssets, uint256 totalShares) internal pure returns (uint256) {
        return shares * (totalAssets + VIRTUAL_ASSETS) / (totalShares + VIRTUAL_SHARES);
    }
}
