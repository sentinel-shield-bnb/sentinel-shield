// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Market parameters of Lista Lending's Moolah (same layout as Morpho Blue).
struct MarketParams {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

/// @notice The part of Moolah that ShieldVault uses. Market ids are `keccak256(abi.encode(MarketParams))`.
interface IMoolahMin {
    function idToMarketParams(bytes32 id)
        external
        view
        returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv);

    function position(bytes32 id, address user)
        external
        view
        returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral);

    function market(bytes32 id)
        external
        view
        returns (
            uint128 totalSupplyAssets,
            uint128 totalSupplyShares,
            uint128 totalBorrowAssets,
            uint128 totalBorrowShares,
            uint128 lastUpdate,
            uint128 fee
        );

    function brokers(bytes32 id) external view returns (address);

    /// @notice Minimum debt a position may keep, in loan-token units, at the oracle's current price.
    function minLoan(MarketParams memory marketParams) external view returns (uint256);

    function accrueInterest(MarketParams memory marketParams) external;

    /// @notice Repays `assets` (or `shares`, exactly one non-zero) of `onBehalf`'s debt, pulling the
    /// loan token from the caller. Needs no authorization from `onBehalf`.
    function repay(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, bytes calldata data)
        external
        returns (uint256 assetsRepaid, uint256 sharesRepaid);
}
