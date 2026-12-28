import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * MAGNATA voando por cima dos apps (APK, Paulo 28/12/2026).
 * Na web isto é inerte: sobrepor/ver tela só existe no app instalado,
 * com permissão aceita pelo cliente, uma por uma.
 */
export type MagnataNativeStatus = {
  overlay: boolean;
  accessibility: boolean;
  notificationAccess: boolean;
  microphone: boolean;
  camera: boolean;
};

type MagnataNativePlugin = {
  status(): Promise<MagnataNativeStatus>;
  requestOverlay(): Promise<void>;
  requestAccessibility(): Promise<void>;
  requestNotificationAccess(): Promise<void>;
  requestMicrophone(): Promise<void>;
  startOverlay(): Promise<void>;
  stopOverlay(): Promise<void>;
  lastContext(): Promise<{
    screenText: string;
    screenAt: number;
    notification: string;
    notificationAt: number;
  }>;
};

const plugin = registerPlugin<MagnataNativePlugin>("MagnataNative");

export const isNativeApp = () => Capacitor.isNativePlatform();
export const magnataNative = plugin;
