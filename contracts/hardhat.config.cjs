// Las pruebas usan la red en memoria de Hardhat; los contratos se compilan con scripts/compilar.mjs
// (solc de npm), por eso `hardhat test` va con --no-compile.
require('@nomicfoundation/hardhat-ethers');

module.exports = {
  solidity: '0.8.34',
  networks: {
    // Moolah compilado con estos ajustes pasa 124 bytes del limite de 24.576 (Lista lo despliega con los suyos)
    hardhat: { hardfork: 'cancun', allowUnlimitedContractSize: true },
  },
  paths: { tests: 'test', cache: 'cache', artifacts: 'cache/hardhat-artifacts' },
  mocha: { timeout: 300000 },
};
