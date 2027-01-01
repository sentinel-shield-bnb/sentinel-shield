// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// Test doubles for the parts of Lista's stack around Moolah. Moolah itself runs from its real
// source code (vendor/moolah).

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

contract MockERC20 is ERC20 {
    uint8 internal immutable DECIMALS;

    constructor(string memory name, string memory symbol, uint8 decimals_) ERC20(name, symbol) {
        DECIMALS = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return DECIMALS;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Like Lista's StockOracle: USD prices with 8 decimals, and `peek` reverts for a stock
/// while its market is closed. Tokens that are not stocks (the loan token) are always priced.
contract MockStockOracle {
    mapping(address => uint256) public price;
    mapping(address => bool) public closed;

    function setPrice(address asset, uint256 usd8) external {
        price[asset] = usd8;
    }

    function setClosed(address asset, bool isClosed) external {
        closed[asset] = isClosed;
    }

    function peek(address asset) external view returns (uint256) {
        require(!closed[asset], "market closed");
        uint256 p = price[asset];
        require(p != 0, "no price");
        return p;
    }
}

struct MarketParamsM {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

struct MarketM {
    uint128 totalSupplyAssets;
    uint128 totalSupplyShares;
    uint128 totalBorrowAssets;
    uint128 totalBorrowShares;
    uint128 lastUpdate;
    uint128 fee;
}

/// @notice Fixed borrow rate per second (WAD).
contract MockIrm {
    uint256 public rate;

    function setRate(uint256 ratePerSecond) external {
        rate = ratePerSecond;
    }

    function borrowRate(MarketParamsM memory, MarketM memory) external view returns (uint256) {
        return rate;
    }

    function borrowRateView(MarketParamsM memory, MarketM memory) external view returns (uint256) {
        return rate;
    }
}

/// @notice Just enough of a Lista broker for Moolah to accept it on a market.
contract MockBroker {
    address public immutable LOAN_TOKEN;
    address public immutable COLLATERAL_TOKEN;
    bytes32 public immutable MARKET_ID;

    constructor(address loanToken, address collateralToken, bytes32 marketId) {
        LOAN_TOKEN = loanToken;
        COLLATERAL_TOKEN = collateralToken;
        MARKET_ID = marketId;
    }
}

/// @notice Makes the compiler emit ERC1967Proxy, which Moolah is deployed behind.
contract ProxyImport {
    function proxyCode() external pure returns (bytes memory) {
        return type(ERC1967Proxy).creationCode;
    }
}

/// @notice An exchange with Uniswap's `exactInput`, at the oracle's price less a fee, and as far from it as told.
contract MockRouter {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    MockStockOracle internal immutable ORACLE;
    uint256 public feeBps = 5;
    int256 public skewBps;
    bytes public lastPath;

    constructor(MockStockOracle oracle) {
        ORACLE = oracle;
    }

    /// @param bps How much worse (positive) or better than the oracle's price it trades.
    function setSkew(int256 bps) external {
        skewBps = bps;
    }

    function exactInput(ExactInputParams calldata p) external payable returns (uint256 out) {
        address from = address(bytes20(p.path[:20]));
        address to = address(bytes20(p.path[p.path.length - 20:]));
        lastPath = p.path;
        out = p.amountIn * ORACLE.price(from) / ORACLE.price(to);
        out = out * (10_000 - feeBps) / 10_000;
        out = uint256(int256(out) * (10_000 - skewBps) / 10_000);
        require(out >= p.amountOutMinimum, "Too little received");
        ERC20(from).transferFrom(msg.sender, address(this), p.amountIn);
        MockERC20(to).mint(p.recipient, out);
    }
}

/// @dev Burns whatever gas it is given when somebody sends it money.
contract MockGasPit {
    receive() external payable {
        while (true) {}
    }
}

/// @dev What Shield uses of Multicall3.
contract MockMulticall3 {
    struct Call3 {
        address target;
        bool allowFailure;
        bytes callData;
    }

    struct Result {
        bool success;
        bytes returnData;
    }

    function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory r) {
        r = new Result[](calls.length);
        for (uint256 i; i < calls.length; i++) {
            (r[i].success, r[i].returnData) = calls[i].target.call(calls[i].callData);
            require(r[i].success || calls[i].allowFailure, "Multicall3: call failed");
        }
    }
}

/// @notice The part of Venus's comptroller that matters here: who uses which market, prices, and how far an account is from
/// being liquidated. It is its own oracle.
contract MockComptroller {
    mapping(address => uint256) public getUnderlyingPrice;
    mapping(address => uint256) public cf;
    mapping(address => uint256) public lt;
    mapping(address => MockVToken[]) internal _in;
    uint256 public code;

    function oracle() external view returns (address) {
        return address(this);
    }

    function set(address v, uint256 price, uint256 collateralFactor, uint256 liquidationThreshold) external {
        (getUnderlyingPrice[v], cf[v], lt[v]) = (price, collateralFactor, liquidationThreshold);
    }

    function setCode(uint256 c) external {
        code = c;
    }

    function enterMarkets(MockVToken[] calldata l) external returns (uint256[] memory r) {
        r = new uint256[](l.length);
        for (uint256 i; i < l.length; ++i) enter(msg.sender, l[i]);
    }

    function enter(address who, MockVToken v) public {
        for (uint256 i; i < _in[who].length; ++i) if (address(_in[who][i]) == address(v)) return;
        _in[who].push(v);
    }

    function getAssetsIn(address who) external view returns (MockVToken[] memory) {
        return _in[who];
    }

    function markets(address v) external view returns (bool, uint256, bool, uint256, uint256, uint96, bool) {
        return (true, cf[v], true, lt[v], 1.1e18, 0, true);
    }

    function getAccountLiquidity(address who) public view returns (uint256, uint256, uint256) {
        (uint256 may, uint256 owes) = (0, 0);
        for (uint256 i; i < _in[who].length; ++i) {
            MockVToken v = _in[who][i];
            uint256 price = getUnderlyingPrice[address(v)];
            may += v.balanceOf(who) * v.exchangeRateStored() / 1e18 * price / 1e18 * lt[address(v)] / 1e18;
            owes += v.borrowBalanceStored(who) * price / 1e18;
        }
        return may >= owes ? (code, may - owes, uint256(0)) : (code, uint256(0), owes - may);
    }
}

/// @notice A vToken that lends and takes back, with an interest that the test decides. As Venus's, it answers some of its
/// failures with a number and no revert.
contract MockVToken {
    ERC20 public immutable underlying;
    MockComptroller public immutable comptroller;
    mapping(address => uint256) public balanceOf;
    mapping(address => uint256) internal _owes;
    mapping(address => uint256) internal _index;
    uint256 public exchangeRateStored = 1.05e18;
    uint256 public totalBorrows;
    uint256 public index = 1e18;
    uint256 public pending;
    uint256 public refuses;
    uint256 public constant borrowRatePerBlock = 6e8;
    /// @dev How much of a repayment it leaves untouched.
    uint256 public leaves;

    constructor(ERC20 underlying_, MockComptroller comptroller_) {
        (underlying, comptroller) = (underlying_, comptroller_);
    }

    function setRefuses(uint256 code) external {
        refuses = code;
    }

    function setLeaves(uint256 n) external {
        leaves = n;
    }

    /// @notice Interest that is there and that nobody has accrued yet, of 1e18.
    function setPending(uint256 p) external {
        pending = p;
    }

    function getCash() public view returns (uint256) {
        return underlying.balanceOf(address(this));
    }

    function borrowBalanceStored(address who) public view returns (uint256) {
        return _index[who] == 0 ? 0 : _owes[who] * index / _index[who];
    }

    function accrueInterest() public returns (uint256) {
        if (refuses == 99) return 99;
        totalBorrows += totalBorrows * pending / 1e18;
        index += index * pending / 1e18;
        pending = 0;
        return 0;
    }

    function mint(uint256 n) external returns (uint256) {
        if (refuses != 0) return refuses;
        underlying.transferFrom(msg.sender, address(this), n);
        balanceOf[msg.sender] += n * 1e18 / exchangeRateStored;
        return 0;
    }

    function borrow(uint256 n) external returns (uint256) {
        accrueInterest();
        comptroller.enter(msg.sender, this);
        _set(msg.sender, borrowBalanceStored(msg.sender) + n);
        totalBorrows += n;
        underlying.transfer(msg.sender, n);
        (, uint256 over,) = comptroller.getAccountLiquidity(msg.sender);
        require(over != 0, "insufficient liquidity");
        return 0;
    }

    function repayBorrowBehalf(address who, uint256 n) external returns (uint256) {
        if (refuses != 0) return refuses;
        accrueInterest();
        uint256 owes = borrowBalanceStored(who);
        uint256 takes = (n > owes ? owes : n) - leaves;
        underlying.transferFrom(msg.sender, address(this), takes);
        _set(who, owes - takes);
        totalBorrows -= takes > totalBorrows ? totalBorrows : takes;
        return 0;
    }

    function _set(address who, uint256 owes) internal {
        (_owes[who], _index[who]) = (owes, index);
    }
}
