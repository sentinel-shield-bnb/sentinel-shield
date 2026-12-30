// Loaded before anything else: the libraries of the keys ask for crypto.getRandomValues, which React Native doesn't have.
// It is the phone's own generator.
import { getRandomValues } from "expo-crypto";

const g = globalThis as unknown as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto) g.crypto = {};
if (typeof g.crypto.getRandomValues !== "function") g.crypto.getRandomValues = getRandomValues;
