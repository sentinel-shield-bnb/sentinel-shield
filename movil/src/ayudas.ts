import { Alert, Platform } from "react-native";
import * as Haptics from "expo-haptics";
import * as LocalAuthentication from "expo-local-authentication";

/** How this phone recognises its owner, said as its owner says it. */
export const CARA = Platform.OS === "ios" ? "Face ID" : "your fingerprint";

const calla = (p: Promise<unknown>) => void p.catch(() => undefined);
/** The phone's small vibrations. */
export const vibra = {
  toque: () => calla(Haptics.selectionAsync()),
  bien: () => calla(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  mal: () => calla(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};

/** What somebody cancels isn't a failure. */
export const cancelado = (e: unknown): boolean => /cancel/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e));
export const queDice = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** A question with two buttons. */
export const pregunta = (titulo: string, texto: string, si: string, peligroso = false): Promise<boolean> =>
  new Promise((ok) => Alert.alert(titulo, texto, [{ text: "Cancel", style: "cancel", onPress: () => ok(false) }, { text: si, style: peligroso ? "destructive" : "default", onPress: () => ok(true) }], { cancelable: false }));

/** While the phone asks for a face the app counts as «inactive», and that isn't having gone to another one. */
export const mirando = { ahora: 0 };
export async function conCara<T>(f: () => Promise<T>): Promise<T> { mirando.ahora++; try { return await f(); } finally { mirando.ahora--; } }

/** Whether this phone can recognise its owner in any way: Face ID, a finger or a code. */
export async function tieneCerradura(): Promise<boolean> {
  try { return (await LocalAuthentication.getEnrolledLevelAsync()) > LocalAuthentication.SecurityLevel.NONE; } catch { return false; }
}
/** Asks for Face ID, a finger or the phone's code. A phone without any of them can't ask for anything. */
export async function mirarCara(para: string): Promise<boolean> {
  if (!(await tieneCerradura())) return true;
  try { return (await conCara(() => LocalAuthentication.authenticateAsync({ promptMessage: para, cancelLabel: "Cancel", disableDeviceFallback: false }))).success; } catch { return false; }
}
