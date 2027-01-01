// The site's own scripts, for the tests: what the app reads and signs is what they write.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const caja = { TextEncoder, TextDecoder, crypto: globalThis.crypto, console, setTimeout, clearTimeout };
caja.globalThis = caja;
vm.createContext(caja);
for (const f of ["keccak.js", "abi.js", "venus.js", "lista.js", "evm.js"]) vm.runInContext(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"), caja);
export const { shieldLista: L, shieldAbi: A, shieldEvm: evm, shieldVenus: V } = caja;
/** A market of NVIDIA's share, as the site has it. */
export const NVIDIA = { symbol: "NVDAB", loan: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", collateral: "0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436", oracle: "0x526D09c604A17D98cb1f260a7774A239990dbDfb", irm: "0xFe7dAe87Ebb11a7BEB9F534BB23267992d9cDe7c", lltv: "750000000000000000" };
export const LISTA = "0x8F73b65B4caAf64FBA2aF91cC5D4a2A1318E5D8C";
export const E18 = 10n ** 18n;