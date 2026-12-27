// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IMoolahMin, MarketParams} from "./IMoolahMin.sol";

/// @notice What a borrower does on Lista Lending's Moolah, on top of what ShieldVault uses.
interface IMoolahLoan is IMoolahMin {
    /// @notice The collateral's price in loan tokens, scaled by 1e36 (both tokens with their own decimals).
    function getPrice(MarketParams calldata marketParams) external view returns (uint256);

    function supplyCollateral(MarketParams calldata marketParams, uint256 assets, address onBehalf, bytes calldata data) external;

    function borrow(MarketParams calldata marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver)
        external
        returns (uint256 assetsBorrowed, uint256 sharesBorrowed);

    function withdrawCollateral(MarketParams calldata marketParams, uint256 assets, address onBehalf, address receiver) external;
}
