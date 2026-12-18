//! Interfaces on-chain de Lista Lending (solo las funciones y eventos que se leen).
//! Copiadas de `lista-dao/moolah`: `StockOracleSwitch.sol`, `StockOracle.sol` e `IMoolah.sol`.

use alloy::sol;

sol! {
    /// Interruptor de mercado de los bStocks. Una accion dada de alta esta abierta solo si el
    /// interruptor global y el suyo estan encendidos; las no dadas de alta pasan sin control.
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

    /// Oraculo de los mercados de bStocks: con la accion cerrada, `peek` revierte, y con el
    /// revierten pedir prestado, retirar colateral y liquidar en Moolah.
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
