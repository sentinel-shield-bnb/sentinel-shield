// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ShieldVault} from "./ShieldVault.sol";
import {IMoolahMin} from "./interfaces/IMoolahMin.sol";

/// @title ShieldVaultFactory
/// @notice Deploys one ShieldVault per (market, borrower, owner, seal) at an address known in advance.
/// @dev Invisible vaults. The address also depends on a secret `seal`, so nothing on-chain links it
/// to a loan, or even shows that a loan is protected, until the vault is used:
///   1. The owner signs the agent's policy with `vaultAddress(...)` as a destination. Nothing exists
///      on BNB Chain yet, and without the seal nobody can derive that address from the loan.
///   2. Only when a defense is due does the agent pay that address from its confidential balance.
///   3. `createAndDefend` deploys the vault and repays the loan in the same transaction.
/// That transaction reveals the seal, so anyone can then recompute the address and check that it is
/// exactly the vault of this loan. Anyone may call `createVault` or `createAndDefend`: the address
/// fixes every parameter, so a third party can only deploy the same vault, whose money can only
/// repay this borrower's debt or go back to its owner.
contract ShieldVaultFactory {
    IMoolahMin public immutable MOOLAH;

    event VaultCreated(bytes32 indexed marketId, address indexed borrower, address indexed owner, address vault, bytes32 seal);

    constructor(IMoolahMin moolah) {
        MOOLAH = moolah;
    }

    /// @notice Address of the vault for these parameters and seal, deployed or not.
    function vaultAddress(bytes32 marketId, address borrower, address owner, bytes32 seal) public view returns (address) {
        bytes32 initCodeHash =
            keccak256(abi.encodePacked(type(ShieldVault).creationCode, abi.encode(MOOLAH, marketId, borrower, owner)));
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(marketId, borrower, owner, seal), initCodeHash))))
        );
    }

    /// @notice Deploys the vault, or returns it if it already exists.
    function createVault(bytes32 marketId, address borrower, address owner, bytes32 seal) public returns (address vault) {
        vault = vaultAddress(marketId, borrower, owner, seal);
        if (vault.code.length != 0) return vault;
        vault = address(new ShieldVault{salt: _salt(marketId, borrower, owner, seal)}(MOOLAH, marketId, borrower, owner));
        emit VaultCreated(marketId, borrower, owner, vault, seal);
    }

    /// @notice Deploys the vault if needed and repays the loan from it, in one transaction.
    /// @param maxAssets Most loan-token units to spend; `type(uint256).max` for the whole balance.
    function createAndDefend(bytes32 marketId, address borrower, address owner, bytes32 seal, uint256 maxAssets)
        external
        returns (address vault, uint256 repaid)
    {
        vault = createVault(marketId, borrower, owner, seal);
        repaid = ShieldVault(vault).defend(maxAssets);
    }

    function _salt(bytes32 marketId, address borrower, address owner, bytes32 seal) internal pure returns (bytes32) {
        return keccak256(abi.encode(marketId, borrower, owner, seal));
    }
}
