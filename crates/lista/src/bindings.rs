//! Lista Lending's on-chain interfaces (only the functions and events that are read).
//! Copied from `lista-dao/moolah`: `StockOracleSwitch.sol`, `StockOracle.sol` and `IMoolah.sol`.

#![allow(clippy::too_many_arguments)]

use alloy::sol;

sol! {
    /// The bStocks' market switch. A listed stock is open only if the global switch and its own
    /// are both on; unlisted stocks pass unchecked.
    #[sol(rpc)]
    interface IStockSwitch {
        function globalEnabled() external view returns (bool);
        function registered(address token) external view returns (bool);
        function enabled(address token) external view returns (bool);
        function isEnabled(address token) external view returns (bool);

        event StockSet(address indexed token, bool registered);
        event StockEnable(address indexed token, bool enabled);
        event GlobalEnabledSet(bool enabled);
    }

    /// The bStock markets' oracle: while the stock is closed `peek` reverts, and with it borrowing,
    /// withdrawing collateral and liquidating on Moolah revert too.
    #[sol(rpc)]
    interface IStockOracle {
        function stockSwitch() external view returns (address);
        function resilientOracle() external view returns (address);
        function peek(address asset) external view returns (uint256);
    }

    #[sol(rpc)]
    interface IMoolah {
        struct MarketParams {
            address loanToken;
            address collateralToken;
            address oracle;
            address irm;
            uint256 lltv;
        }

        function idToMarketParams(bytes32 id) external view returns (
            address loanToken, address collateralToken, address oracle, address irm, uint256 lltv
        );
        function market(bytes32 id) external view returns (
            uint128 totalSupplyAssets, uint128 totalSupplyShares,
            uint128 totalBorrowAssets, uint128 totalBorrowShares,
            uint128 lastUpdate, uint128 fee
        );
        function position(bytes32 id, address user) external view returns (
            uint256 supplyShares, uint128 borrowShares, uint128 collateral
        );
        function getPrice(MarketParams calldata marketParams) external view returns (uint256);
        function minLoan(MarketParams memory marketParams) external view returns (uint256);
        function minLoanValue() external view returns (uint256);
        function brokers(bytes32 id) external view returns (address);
        function getLiquidationWhitelist(bytes32 id) external view returns (address[] memory);
        function paused() external view returns (bool);
        function isIrmEnabled(address irm) external view returns (bool);
        function isLltvEnabled(uint256 lltv) external view returns (bool);
    }

    /// Moolah's events the radar reads (EventsLib.sol): the markets created and every account that
    /// borrows, repays or moves collateral, plus the liquidations.
    interface IMoolahEventos {
        struct MarketParams {
            address loanToken;
            address collateralToken;
            address oracle;
            address irm;
            uint256 lltv;
        }
        event CreateMarket(bytes32 indexed id, MarketParams marketParams);
        event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares);
        event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares);
        event SupplyCollateral(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets);
        event WithdrawCollateral(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets);
        event Liquidate(
            bytes32 indexed id, address indexed caller, address indexed borrower,
            uint256 repaidAssets, uint256 repaidShares, uint256 seizedAssets, uint256 badDebtAssets, uint256 badDebtShares
        );
    }

    #[sol(rpc)]
    interface IERC20Meta {
        function symbol() external view returns (string);
        function decimals() external view returns (uint8);
    }

    #[sol(rpc)]
    interface IMulticall3 {
        struct Call3 {
            address target;
            bool allowFailure;
            bytes callData;
        }
        struct Result {
            bool success;
            bytes returnData;
        }
        function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory returnData);
        function getBlockNumber() external view returns (uint256 blockNumber);
        function getCurrentBlockTimestamp() external view returns (uint256 timestamp);
    }
}
