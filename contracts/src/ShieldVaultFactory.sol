// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ShieldVault} from "./ShieldVault.sol";
import {IMoolahMin} from "./interfaces/IMoolahMin.sol";

/// @title ShieldVaultFactory
/// @notice Deploys one ShieldVault per (market, borrower, owner) at an address known in advance.
/// @dev The owner signs the agent's policy with `vaultAddress(...)` as its only destination before
/// the vault exists. Funds sent there early are usable once `createVault` deploys it. Anyone may call
/// `createVault`: the address fixes every parameter, so a third party can only deploy the same vault.
contract ShieldVaultFactory {
    IMoolahMin public immutable MOOLAH;

    event VaultCreated(bytes32 indexed marketId, address indexed borrower, address indexed owner, address vault);

    constructor(IMoolahMin moolah) {
        MOOLAH = moolah;
    }

    /// @notice Address of the vault for these parameters, deployed or not.
    function vaultAddress(bytes32 marketId, address borrower, address owner) public view returns (address) {
        bytes32 initCodeHash =
            keccak256(abi.encodePacked(type(ShieldVault).creationCode, abi.encode(MOOLAH, marketId, borrower, owner)));
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(marketId, borrower, owner), initCodeHash))))
        );
    }

    /// @notice Deploys the vault, or returns it if it already exists.
    function createVault(bytes32 marketId, address borrower, address owner) external returns (address vault) {
        vault = vaultAddress(marketId, borrower, owner);
        if (vault.code.length != 0) return vault;
        vault = address(new ShieldVault{salt: _salt(marketId, borrower, owner)}(MOOLAH, marketId, borrower, owner));
        emit VaultCreated(marketId, borrower, owner, vault);
    }

    function _salt(bytes32 marketId, address borrower, address owner) internal pure returns (bytes32) {
        return keccak256(abi.encode(marketId, borrower, owner));
    }
}
