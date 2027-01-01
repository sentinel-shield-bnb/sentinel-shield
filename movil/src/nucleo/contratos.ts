// The contracts that the app knows by heart. What is signed for any other is asked in another way.
export const CADENA = 56;
export const SITIO = "https://shield.h10xindex.xyz";
export const RP_ID = "shield.h10xindex.xyz";
/** Public nodes of BNB Chain. They are asked about tokens and never about anybody's wallet. */
export const NODOS = ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"];

export const USDT = "0x55d398326f99059ff775485246999027b3197955";
export const USDC = "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d";
export const WBNB = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";

/** The exchanges where the shares trade: the contract of each that swaps. */
export const CASAS: Record<string, string> = {
  "0xb971ef87ede563556b2ed4b1c0b0019111dd85d2": "Uniswap",
  "0x13f4ea83d0bd40e75c8222255bc855a974568dd4": "PancakeSwap",
};
/** Lista's lending contract. */
export const LISTA = "0x8f73b65b4caaf64fba2af91cc5d4a2a1318e5d8c";
/** Venus, for the loans that aren't against a share: who decides what backs them, and the contracts that keep each coin and
 * that lend, with the token of each. */
export const VENUS = "0xfd36e2c2a6789db23113685031d7f16329158384";
export const VENUS_GUARDA: Record<string, string> = {
  "0x6bca74586218db34cdb402295796b79663d816e9": WBNB,
  "0x882c173bc7ff3b7786ca16dfed3dfffb9ee7847b": "0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c",
  "0xf508fcd89b8bd15579dc79a6827cb4686a3592c8": "0x2170ed0880ac9a755fd29b2688956bd959f933f8",
};
export const VENUS_PRESTA: Record<string, string> = { "0xeca88125a5adbe82614ffc12d0db554e2e2867c8": USDC };
/** What an address acts as to do several things in one transaction, in order and all or none of them (EIP-7702):
 * Simple7702Account, by the people of ERC-4337. Only the address itself can order it anything. The app hands an address over
 * to this one and to no other. */
export const DELEGADO = "0x4cd241e8d1510e30b2076397afc7508ae59c66c9";
/** How many loans have an address of their own: eight against shares, on Lista, and three on Venus. Each keeps its number for
 * ever (web/lista.js). */
export const CUANTAS_SUYAS = 11;
/** What Lista asks for a token's price in dollars: it answers for the tokens that Lista knows, and for no other. */
export const ORACULO = "0xf3afd82a4071f272f403dc176916141f44e6c750";
/** Where Lista's markets of shares take their price from. A market with another one could be anybody's, made to take what is
 * left in it. */
export const ORACULOS = [ORACULO, "0x526d09c604a17d98cb1f260a7774a239990dbdfb", "0x21c15e291ebfa6d3172e27b2219fdc16c8ac29eb"];

export type Ficha = { simbolo: string; decimales: number };
/** The tokens whose name needs no asking. */
export const FICHAS: Record<string, Ficha> = {
  [USDT]: { simbolo: "USDT", decimales: 18 },
  [USDC]: { simbolo: "USDC", decimales: 18 },
  [WBNB]: { simbolo: "WBNB", decimales: 18 },
  "0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c": { simbolo: "BTCB", decimales: 18 },
  "0x2170ed0880ac9a755fd29b2688956bd959f933f8": { simbolo: "ETH", decimales: 18 },
  "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d": { simbolo: "USD1", decimales: 18 },
  "0xce24439f2d9c6a2289f741120fe202248b666666": { simbolo: "U", decimales: 18 },
  "0x02fca66c1d1afb4e2a7884261eb00f63598a7436": { simbolo: "NVDAB", decimales: 18 },
  "0x5b1910eaad6450e50f816082aa078c41f10c292f": { simbolo: "TSLAB", decimales: 18 },
  "0x431a3bee82e2ca41e49895cbece5bb0f76a89b7a": { simbolo: "AAPLB", decimales: 18 },
  "0x1a4b499833a79a09ad7cf1d42d7dacf71e92eb00": { simbolo: "AMZNB", decimales: 18 },
  "0x75fd4cf6f8392e41e70391d60c90c0d5211603a1": { simbolo: "AMDB", decimales: 18 },
  "0x80f3d493ebce97e343c53d29a137942416b4ffc0": { simbolo: "CRCLB", decimales: 18 },
  "0xbe9d156892e55e7154bcd3cb0fea677f9d3103e1": { simbolo: "SPCXB", decimales: 18 },
};
