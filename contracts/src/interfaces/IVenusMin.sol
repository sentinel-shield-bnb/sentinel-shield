// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The part of a Venus market (vToken, Core Pool on BNB Chain) that VenusAdapter uses.
interface IVToken {
    function underlying() external view returns (address);

    function getCash() external view returns (uint256);

    function totalBorrows() external view returns (uint256);

    function borrowRatePerBlock() external view returns (uint256);

    function accrueInterest() external returns (uint256);

    /// @notice What `account` owes, with the interest up to the last time it was accrued.
    function borrowBalanceStored(address account) external view returns (uint256);

    function balanceOf(address account) external view returns (uint256);

    function exchangeRateStored() external view returns (uint256);

    /// @return An error code: 0 if it went well. Venus reverts on some failures and only returns a number on others.
    function repayBorrowBehalf(address borrower, uint256 repayAmount) external returns (uint256);
}

interface IVenusComptroller {
    function oracle() external view returns (IVenusOracle);

    function getAssetsIn(address account) external view returns (IVToken[] memory);

    /// @return error, and then how far `account` is over and under being liquidated, in USD with 18 decimals.
    function getAccountLiquidity(address account) external view returns (uint256, uint256, uint256);

    /// @dev The Core Pool returns more words than these two after the first, which is whether it is listed.
    function markets(address vToken) external view returns (bool isListed, uint256 collateralFactor, bool isVenus, uint256 liquidationThreshold);
}

interface IVenusOracle {
    /// @return USD with 36 minus the token's decimals.
    function getUnderlyingPrice(IVToken vToken) external view returns (uint256);
}
