import { execFile, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { resolveDataDir } from '../config/paths.mjs';
import { ensureStudioIcon, ICON_DESIGN_VERSION } from './icon-gen.mjs';
import {
  buildUnixDesktopApp,
  createUnixDesktopShortcuts,
  findChromiumAppBrowser,
  findSwiftCompiler,
  LINUX_LAUNCHER_NAME,
  MAC_APP_BUNDLE_NAME,
  MAC_EXECUTABLE_NAME,
  NATIVE_HOST_SWIFT_HASH,
} from './unix-desktop.mjs';

export {
  buildLinuxStudioDesktopEntry,
  buildMacStudioInfoPlist,
  buildUnixStudioLauncherScript,
  findChromiumAppBrowser,
  findSwiftCompiler,
  LINUX_DESKTOP_FILE_NAME,
  LINUX_LAUNCHER_NAME,
  MAC_APP_BUNDLE_NAME,
  MAC_BUNDLE_ID,
  MAC_EXECUTABLE_NAME,
  NATIVE_HOST_SWIFT_HASH,
  NATIVE_HOST_SWIFT_SOURCE,
} from './unix-desktop.mjs';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const STUDIO_APP_NAME = 'Antigravity Enhanced';
export const STUDIO_BINARY_NAME = 'AntigravityEnhancedStudio.exe';
export const DIST_BINARY_NAME = 'Antigravity Enhanced.exe';
export const STUDIO_WINDOW_TITLE = 'Antigravity Enhanced';
export const DESKTOP_USER_AGENT_TOKEN = 'AntigravityEnhancedDesktop/1.0';
export const SINGLE_INSTANCE_MUTEX = 'Local\\AntigravityEnhancedStudioSingleInstance';

export const DEFAULT_WINDOW_STATE = Object.freeze({
  width: 1220,
  height: 820,
  minWidth: 900,
  minHeight: 620,
  maximized: false,
});

// Self-contained C# 5 (.NET Framework 4.x built-in csc.exe) native Windows 11 WebView2 host.
// Zero NuGet / zero external DLLs: loads installed Microsoft Edge WebView2 Runtime's
// EmbeddedBrowserWebView.dll directly via COM interop.
export const NATIVE_HOST_CS_SOURCE = `using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace AntigravityEnhancedStudio {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct COREWEBVIEW2_COLOR {
    public byte A;
    public byte R;
    public byte G;
    public byte B;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct COREWEBVIEW2_PHYSICAL_KEY_STATUS {
    public uint RepeatCount;
    public uint ScanCode;
    public int IsExtendedKey;
    public int IsMenuKeyDown;
    public int WasKeyDown;
    public int IsKeyReleased;
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("4e8a3389-c9d8-4bd2-b6b5-124fee6cc14d")]
  public interface ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
    [PreserveSig]
    int Invoke(int errorCode, [MarshalAs(UnmanagedType.Interface)] ICoreWebView2Environment createdEnvironment);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("6c4819f3-c9b7-4260-812c-f9dc4243d44c")]
  public interface ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
    [PreserveSig]
    int Invoke(int errorCode, [MarshalAs(UnmanagedType.Interface)] ICoreWebView2Controller createdController);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("b96d755e-0319-4e92-a296-23436f46a1fc")]
  public interface ICoreWebView2Environment {
    [PreserveSig]
    int CreateCoreWebView2Controller(
      IntPtr parentWindow,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2CreateCoreWebView2ControllerCompletedHandler handler);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("4d00c0d1-9434-4eb6-8078-8697a560334f")]
  public interface ICoreWebView2Controller {
    [PreserveSig] int get_IsVisible(out int isVisible);
    [PreserveSig] int put_IsVisible(int isVisible);
    [PreserveSig] int get_Bounds(out RECT bounds);
    [PreserveSig] int put_Bounds(RECT bounds);
    [PreserveSig] int get_ZoomFactor(out double zoomFactor);
    [PreserveSig] int put_ZoomFactor(double zoomFactor);
    [PreserveSig] int add_ZoomFactorChanged(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_ZoomFactorChanged(long token);
    [PreserveSig] int SetBoundsAndZoomFactor(RECT bounds, double zoomFactor);
    [PreserveSig] int MoveFocus(int reason);
    [PreserveSig] int add_MoveFocusRequested(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_MoveFocusRequested(long token);
    [PreserveSig] int add_GotFocus(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_GotFocus(long token);
    [PreserveSig] int add_LostFocus(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_LostFocus(long token);
    [PreserveSig] int add_AcceleratorKeyPressed([MarshalAs(UnmanagedType.Interface)] ICoreWebView2AcceleratorKeyPressedEventHandler eventHandler, out long token);
    [PreserveSig] int remove_AcceleratorKeyPressed(long token);
    [PreserveSig] int get_ParentWindow(out IntPtr parentWindow);
    [PreserveSig] int put_ParentWindow(IntPtr parentWindow);
    [PreserveSig] int NotifyParentWindowPositionChanged();
    [PreserveSig] int Close();
    [PreserveSig] int get_CoreWebView2([MarshalAs(UnmanagedType.Interface)] out ICoreWebView2 coreWebView2);
  }

  // Standalone COM interface declaration repeating base slots (CLR does not inherit COM vtables)
  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("c979903e-d4ca-4228-92eb-47ee3fa96eab")]
  public interface ICoreWebView2Controller2 {
    [PreserveSig] int get_IsVisible(out int isVisible);
    [PreserveSig] int put_IsVisible(int isVisible);
    [PreserveSig] int get_Bounds(out RECT bounds);
    [PreserveSig] int put_Bounds(RECT bounds);
    [PreserveSig] int get_ZoomFactor(out double zoomFactor);
    [PreserveSig] int put_ZoomFactor(double zoomFactor);
    [PreserveSig] int add_ZoomFactorChanged(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_ZoomFactorChanged(long token);
    [PreserveSig] int SetBoundsAndZoomFactor(RECT bounds, double zoomFactor);
    [PreserveSig] int MoveFocus(int reason);
    [PreserveSig] int add_MoveFocusRequested(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_MoveFocusRequested(long token);
    [PreserveSig] int add_GotFocus(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_GotFocus(long token);
    [PreserveSig] int add_LostFocus(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_LostFocus(long token);
    [PreserveSig] int add_AcceleratorKeyPressed(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_AcceleratorKeyPressed(long token);
    [PreserveSig] int get_ParentWindow(out IntPtr parentWindow);
    [PreserveSig] int put_ParentWindow(IntPtr parentWindow);
    [PreserveSig] int NotifyParentWindowPositionChanged();
    [PreserveSig] int Close();
    [PreserveSig] int get_CoreWebView2(out IntPtr coreWebView2);
    [PreserveSig] int get_DefaultBackgroundColor(out COREWEBVIEW2_COLOR backgroundColor);
    [PreserveSig] int put_DefaultBackgroundColor(COREWEBVIEW2_COLOR backgroundColor);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("e562e4f0-d7fa-43ac-8d71-c05150499f00")]
  public interface ICoreWebView2Settings {
    [PreserveSig] int get_IsScriptEnabled(out int isScriptEnabled);
    [PreserveSig] int put_IsScriptEnabled(int isScriptEnabled);
    [PreserveSig] int get_IsWebMessageEnabled(out int isWebMessageEnabled);
    [PreserveSig] int put_IsWebMessageEnabled(int isWebMessageEnabled);
    [PreserveSig] int get_AreDefaultScriptDialogsEnabled(out int areDefaultScriptDialogsEnabled);
    [PreserveSig] int put_AreDefaultScriptDialogsEnabled(int areDefaultScriptDialogsEnabled);
    [PreserveSig] int get_IsStatusBarEnabled(out int isStatusBarEnabled);
    [PreserveSig] int put_IsStatusBarEnabled(int isStatusBarEnabled);
    [PreserveSig] int get_AreDevToolsEnabled(out int areDevToolsEnabled);
    [PreserveSig] int put_AreDevToolsEnabled(int areDevToolsEnabled);
    [PreserveSig] int get_AreDefaultContextMenusEnabled(out int enabled);
    [PreserveSig] int put_AreDefaultContextMenusEnabled(int enabled);
    [PreserveSig] int get_AreHostObjectsAllowed(out int allowed);
    [PreserveSig] int put_AreHostObjectsAllowed(int allowed);
    [PreserveSig] int get_IsZoomControlEnabled(out int enabled);
    [PreserveSig] int put_IsZoomControlEnabled(int enabled);
    [PreserveSig] int get_IsBuiltInErrorPageEnabled(out int enabled);
    [PreserveSig] int put_IsBuiltInErrorPageEnabled(int enabled);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("ee9a0f68-f46c-4e32-ac23-ef8cac224d2a")]
  public interface ICoreWebView2Settings2 {
    [PreserveSig] int get_IsScriptEnabled(out int isScriptEnabled);
    [PreserveSig] int put_IsScriptEnabled(int isScriptEnabled);
    [PreserveSig] int get_IsWebMessageEnabled(out int isWebMessageEnabled);
    [PreserveSig] int put_IsWebMessageEnabled(int isWebMessageEnabled);
    [PreserveSig] int get_AreDefaultScriptDialogsEnabled(out int areDefaultScriptDialogsEnabled);
    [PreserveSig] int put_AreDefaultScriptDialogsEnabled(int areDefaultScriptDialogsEnabled);
    [PreserveSig] int get_IsStatusBarEnabled(out int isStatusBarEnabled);
    [PreserveSig] int put_IsStatusBarEnabled(int isStatusBarEnabled);
    [PreserveSig] int get_AreDevToolsEnabled(out int areDevToolsEnabled);
    [PreserveSig] int put_AreDevToolsEnabled(int areDevToolsEnabled);
    [PreserveSig] int get_AreDefaultContextMenusEnabled(out int enabled);
    [PreserveSig] int put_AreDefaultContextMenusEnabled(int enabled);
    [PreserveSig] int get_AreHostObjectsAllowed(out int allowed);
    [PreserveSig] int put_AreHostObjectsAllowed(int allowed);
    [PreserveSig] int get_IsZoomControlEnabled(out int enabled);
    [PreserveSig] int put_IsZoomControlEnabled(int enabled);
    [PreserveSig] int get_IsBuiltInErrorPageEnabled(out int enabled);
    [PreserveSig] int put_IsBuiltInErrorPageEnabled(int enabled);
    [PreserveSig] int get_UserAgent([MarshalAs(UnmanagedType.LPWStr)] out string userAgent);
    [PreserveSig] int put_UserAgent([MarshalAs(UnmanagedType.LPWStr)] string userAgent);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("5b495469-e119-438a-9b18-7604f25f2e49")]
  public interface ICoreWebView2NavigationStartingEventArgs {
    [PreserveSig] int get_Uri([MarshalAs(UnmanagedType.LPWStr)] out string uri);
    [PreserveSig] int get_IsUserInitiated(out int isUserInitiated);
    [PreserveSig] int get_IsRedirected(out int isRedirected);
    [PreserveSig] int get_RequestHeaders(out IntPtr requestHeaders);
    [PreserveSig] int get_Cancel(out int cancel);
    [PreserveSig] int put_Cancel(int cancel);
    [PreserveSig] int get_NavigationId(out ulong navigationId);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("9adbe429-f36d-432b-9ddc-f8881fbd76e3")]
  public interface ICoreWebView2NavigationStartingEventHandler {
    [PreserveSig]
    int Invoke(
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2 sender,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2NavigationStartingEventArgs args);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("30d68b7d-20d9-4752-a9ca-ec8448fbb5c1")]
  public interface ICoreWebView2NavigationCompletedEventArgs {
    [PreserveSig] int get_IsSuccess(out int isSuccess);
    [PreserveSig] int get_WebErrorStatus(out int webErrorStatus);
    [PreserveSig] int get_NavigationId(out ulong navigationId);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("d33a35bf-1c49-4f98-93ab-006e0533fe1c")]
  public interface ICoreWebView2NavigationCompletedEventHandler {
    [PreserveSig]
    int Invoke(
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2 sender,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2NavigationCompletedEventArgs args);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("34acb11c-fc37-4418-9132-f9c21d1eafb9")]
  public interface ICoreWebView2NewWindowRequestedEventArgs {
    [PreserveSig] int get_Uri([MarshalAs(UnmanagedType.LPWStr)] out string uri);
    [PreserveSig] int put_NewWindow([MarshalAs(UnmanagedType.Interface)] ICoreWebView2 newWindow);
    [PreserveSig] int get_NewWindow([MarshalAs(UnmanagedType.Interface)] out ICoreWebView2 newWindow);
    [PreserveSig] int put_Handled(int handled);
    [PreserveSig] int get_Handled(out int handled);
    [PreserveSig] int get_IsUserInitiated(out int isUserInitiated);
    [PreserveSig] int GetDeferral(out IntPtr deferral);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("d4c185fe-c81c-4989-97af-2d3fa7ab5651")]
  public interface ICoreWebView2NewWindowRequestedEventHandler {
    [PreserveSig]
    int Invoke(
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2 sender,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2NewWindowRequestedEventArgs args);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("9f760f8a-fb79-42be-9990-7b56900fa9c7")]
  public interface ICoreWebView2AcceleratorKeyPressedEventArgs {
    [PreserveSig] int get_KeyEventKind(out int keyEventKind);
    [PreserveSig] int get_VirtualKey(out uint virtualKey);
    [PreserveSig] int get_KeyEventLParam(out int lParam);
    [PreserveSig] int get_PhysicalKeyStatus(out COREWEBVIEW2_PHYSICAL_KEY_STATUS physicalKeyStatus);
    [PreserveSig] int get_Handled(out int handled);
    [PreserveSig] int put_Handled(int handled);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("b29c7e28-fa79-41a8-8e44-65811c76dcb2")]
  public interface ICoreWebView2AcceleratorKeyPressedEventHandler {
    [PreserveSig]
    int Invoke(
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2Controller sender,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2AcceleratorKeyPressedEventArgs args);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0f99a40c-e962-4207-9e92-e3d542eff849")]
  public interface ICoreWebView2WebMessageReceivedEventArgs {
    [PreserveSig] int get_Source([MarshalAs(UnmanagedType.LPWStr)] out string source);
    [PreserveSig] int get_WebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] out string webMessageAsJson);
    [PreserveSig] int TryGetWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] out string webMessageAsString);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("57213f19-00e6-49fa-8e07-898ea01ecbd2")]
  public interface ICoreWebView2WebMessageReceivedEventHandler {
    [PreserveSig]
    int Invoke(
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2 sender,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2WebMessageReceivedEventArgs args);
  }

  [ComImport, ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("76eceacb-0462-4d94-ac83-423a6793775e")]
  public interface ICoreWebView2 {
    [PreserveSig] int get_Settings([MarshalAs(UnmanagedType.Interface)] out ICoreWebView2Settings settings);
    [PreserveSig] int get_Source([MarshalAs(UnmanagedType.LPWStr)] out string uri);
    [PreserveSig] int Navigate([MarshalAs(UnmanagedType.LPWStr)] string uri);
    [PreserveSig] int NavigateToString([MarshalAs(UnmanagedType.LPWStr)] string htmlContent);
    [PreserveSig] int add_NavigationStarting([MarshalAs(UnmanagedType.Interface)] ICoreWebView2NavigationStartingEventHandler eventHandler, out long token);
    [PreserveSig] int remove_NavigationStarting(long token);
    [PreserveSig] int add_ContentLoading(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_ContentLoading(long token);
    [PreserveSig] int add_SourceChanged(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_SourceChanged(long token);
    [PreserveSig] int add_HistoryChanged(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_HistoryChanged(long token);
    [PreserveSig] int add_NavigationCompleted([MarshalAs(UnmanagedType.Interface)] ICoreWebView2NavigationCompletedEventHandler eventHandler, out long token);
    [PreserveSig] int remove_NavigationCompleted(long token);
    [PreserveSig] int add_FrameNavigationStarting(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_FrameNavigationStarting(long token);
    [PreserveSig] int add_FrameNavigationCompleted(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_FrameNavigationCompleted(long token);
    [PreserveSig] int add_ScriptDialogOpening(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_ScriptDialogOpening(long token);
    [PreserveSig] int add_PermissionRequested(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_PermissionRequested(long token);
    [PreserveSig] int add_ProcessFailed(IntPtr eventHandler, out long token);
    [PreserveSig] int remove_ProcessFailed(long token);
    [PreserveSig] int AddScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string javaScript, IntPtr handler);
    [PreserveSig] int RemoveScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string id);
    [PreserveSig] int ExecuteScript([MarshalAs(UnmanagedType.LPWStr)] string javaScript, IntPtr handler);
    [PreserveSig] int CapturePreview(int imageFormat, IntPtr imageStream, IntPtr handler);
    [PreserveSig] int Reload();
    [PreserveSig] int PostWebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] string webMessageAsJson);
    [PreserveSig] int PostWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] string webMessageAsString);
    [PreserveSig] int add_WebMessageReceived([MarshalAs(UnmanagedType.Interface)] ICoreWebView2WebMessageReceivedEventHandler eventHandler, out long token);
    [PreserveSig] int remove_WebMessageReceived(long token);
    [PreserveSig] int CallDevToolsProtocolMethod([MarshalAs(UnmanagedType.LPWStr)] string methodName, [MarshalAs(UnmanagedType.LPWStr)] string parametersAsJson, IntPtr handler);
    [PreserveSig] int get_BrowserProcessId(out uint value);
    [PreserveSig] int get_CanGoBack(out int canGoBack);
    [PreserveSig] int get_CanGoForward(out int canGoForward);
    [PreserveSig] int GoBack();
    [PreserveSig] int GoForward();
    [PreserveSig] int GetDevToolsProtocolEventReceiver([MarshalAs(UnmanagedType.LPWStr)] string eventName, out IntPtr receiver);
    [PreserveSig] int Stop();
    [PreserveSig] int add_NewWindowRequested([MarshalAs(UnmanagedType.Interface)] ICoreWebView2NewWindowRequestedEventHandler eventHandler, out long token);
    [PreserveSig] int remove_NewWindowRequested(long token);
  }

  internal static class NativeWin32 {
    public const string WINDOW_PROP_NAME = "AntigravityEnhancedStudioWindow";
    public const string APP_USER_MODEL_ID = "AntigravityEnhanced.DesktopStudio";
    public const int DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19;
    public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    public const int DWMWA_BORDER_COLOR = 34;
    public const int DWMWA_CAPTION_COLOR = 35;
    public const int DWMWCP_ROUND = 2;
    public const int SW_RESTORE = 9;
    public const int SW_SHOW = 5;
    public const uint LOAD_WITH_ALTERED_SEARCH_PATH = 0x00000008;
    public const uint IMAGE_ICON = 1;
    public const uint LR_LOADFROMFILE = 0x00000010;
    public const uint WM_SETICON = 0x0080;
    public const int VK_SHIFT = 0x10;
    public const int VK_CONTROL = 0x11;
    public const int VK_MENU = 0x12;
    public const uint VK_ESCAPE = 0x1B;
    public const uint VK_LEFT = 0x25;
    public const uint VK_RIGHT = 0x27;
    public const uint VK_0 = 0x30;
    public const uint VK_C = 0x43;
    public const uint VK_F = 0x46;
    public const uint VK_G = 0x47;
    public const uint VK_H = 0x48;
    public const uint VK_I = 0x49;
    public const uint VK_J = 0x4A;
    public const uint VK_L = 0x4C;
    public const uint VK_N = 0x4E;
    public const uint VK_O = 0x4F;
    public const uint VK_P = 0x50;
    public const uint VK_R = 0x52;
    public const uint VK_S = 0x53;
    public const uint VK_T = 0x54;
    public const uint VK_U = 0x55;
    public const uint VK_NUMPAD0 = 0x60;
    public const uint VK_ADD = 0x6B;
    public const uint VK_SUBTRACT = 0x6D;
    public const uint VK_F3 = 0x72;
    public const uint VK_F5 = 0x74;
    public const uint VK_F11 = 0x7A;
    public const uint VK_F12 = 0x7B;
    public const uint VK_OEM_PLUS = 0xBB;
    public const uint VK_OEM_MINUS = 0xBD;
    public static readonly IntPtr HWND_BROADCAST = new IntPtr(0xFFFF);
    public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [UnmanagedFunctionPointer(CallingConvention.StdCall, CharSet = CharSet.Unicode)]
    public delegate int CreateWebViewEnvironmentWithOptionsInternalDelegate(
      [MarshalAs(UnmanagedType.I1)] bool checkRunningInstanceOnly,
      int runtimeType,
      [MarshalAs(UnmanagedType.LPWStr)] string userDataFolder,
      IntPtr environmentOptions,
      [MarshalAs(UnmanagedType.Interface)] ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler handler);

    [DllImport("dwmapi.dll")]
    public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    public static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string AppID);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr LoadLibraryEx(string lpFileName, IntPtr hFile, uint dwFlags);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    public static extern IntPtr GetProcAddress(IntPtr hModule, string procName);

    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern uint RegisterWindowMessage(string lpString);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool SetProp(IntPtr hWnd, string lpString, IntPtr hData);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr GetProp(IntPtr hWnd, string lpString);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr RemoveProp(IntPtr hWnd, string lpString);

    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool AllowSetForegroundWindow(int dwProcessId);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern short GetKeyState(int nVirtKey);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr LoadImage(IntPtr hInst, string name, uint type, int cx, int cy, uint fuLoad);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    public static void ApplyDarkTitlebar(IntPtr hwnd) {
      ApplyTitlebarTheme(hwnd, true);
    }

    public static void ApplyTitlebarTheme(IntPtr hwnd, bool isDark) {
      if (hwnd == IntPtr.Zero) return;
      try {
        int dark = isDark ? 1 : 0;
        int hr = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        if (hr != 0) {
          DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, ref dark, sizeof(int));
        }
        // Material 3 Dark (#0E1117) vs Light (#EFF3FC) seamless Windows 11 caption & border (COLORREF = 0x00BBGGRR)
        int captionColor = isDark ? 0x0017110E : 0x00FCF3EF;
        DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, ref captionColor, sizeof(int));
        int cornerPref = DWMWCP_ROUND;
        DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref cornerPref, sizeof(int));
        int borderColor = isDark ? 0x00342A24 : 0x00E0D2C8;
        DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ref borderColor, sizeof(int));
      } catch {
        // Non-fatal on older Windows builds
      }
    }
  }

  internal sealed class WindowStateData {
    public bool HasPosition;
    public int X;
    public int Y;
    public int Width = 1220;
    public int Height = 820;
    public bool Maximized;

    private static int ParseIntField(string json, string key, int fallback, out bool found) {
      found = false;
      Match m = Regex.Match(json, "\\"" + key + "\\"\\\\s*:\\\\s*(-?\\\\d+)");
      int val;
      if (m.Success && int.TryParse(m.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out val)) {
        found = true;
        return val;
      }
      return fallback;
    }

    private static bool ParseBoolField(string json, string key, bool fallback) {
      Match m = Regex.Match(json, "\\"" + key + "\\"\\\\s*:\\\\s*(true|false)", RegexOptions.IgnoreCase);
      if (m.Success) return string.Equals(m.Groups[1].Value, "true", StringComparison.OrdinalIgnoreCase);
      return fallback;
    }

    public static WindowStateData Load(string path) {
      WindowStateData data = new WindowStateData();
      if (string.IsNullOrEmpty(path) || !File.Exists(path)) return data;
      try {
        string text = File.ReadAllText(path, Encoding.UTF8);
        bool fx, fy, fw, fh;
        int x = ParseIntField(text, "x", 0, out fx);
        int y = ParseIntField(text, "y", 0, out fy);
        int w = ParseIntField(text, "width", 1220, out fw);
        int h = ParseIntField(text, "height", 820, out fh);
        data.Width = Math.Max(900, Math.Min(4096, w));
        data.Height = Math.Max(620, Math.Min(2560, h));
        data.Maximized = ParseBoolField(text, "maximized", false);
        if (fx && fy) {
          Rectangle rect = new Rectangle(x, y, data.Width, data.Height);
          foreach (Screen scr in Screen.AllScreens) {
            Rectangle inter = Rectangle.Intersect(scr.WorkingArea, rect);
            if (inter.Width >= 200 && inter.Height >= 150) {
              data.X = x;
              data.Y = y;
              data.HasPosition = true;
              break;
            }
          }
        }
      } catch {
        // Ignore corrupt state file and use defaults
      }
      return data;
    }

    public void Save(string path) {
      if (string.IsNullOrEmpty(path)) return;
      try {
        string dir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
        string json = string.Format(
          CultureInfo.InvariantCulture,
          "{{\\n  \\"x\\": {0},\\n  \\"y\\": {1},\\n  \\"width\\": {2},\\n  \\"height\\": {3},\\n  \\"maximized\\": {4}\\n}}\\n",
          X, Y, Math.Max(900, Width), Math.Max(620, Height), Maximized ? "true" : "false"
        );
        string tmp = path + ".tmp-" + Process.GetCurrentProcess().Id;
        File.WriteAllText(tmp, json, new UTF8Encoding(false));
        if (File.Exists(path)) File.Delete(path);
        File.Move(tmp, path);
      } catch {
        // Non-fatal
      }
    }
  }

  internal sealed class StudioOptions {
    public string Url = "http://127.0.0.1:19420/?desktop=1";
    public bool UrlExplicit = false;
    public string UserDataDir = "";
    public string StatePath = "";
    public string PidPath = "";
    public string IconPath = "";
    public string WebView2DllPath = "";
    public string MutexName = "Local\\\\AntigravityEnhancedStudioSingleInstance";
    public string Title = "Antigravity Enhanced";
    public bool DevTools = false;
    public bool SelfTest = false;
    public string SelfTestOut = "";
    public int SelfTestTimeoutMs = 12000;
  }

  public sealed class StudioForm : Form {
    private readonly StudioOptions _opts;
    private readonly uint _focusMessageId;
    private readonly Uri _baseUri;
    private readonly List<object> _comHandlers = new List<object>();

    private ICoreWebView2Environment _env;
    private ICoreWebView2Controller _controller;
    private ICoreWebView2 _webview;
    private IntPtr _webViewDllModule = IntPtr.Zero;
    private bool _isFullscreen = false;
    private bool _isLightTheme = false;
    private FormBorderStyle _preFsBorderStyle = FormBorderStyle.Sizable;
    private FormWindowState _preFsWindowState = FormWindowState.Normal;
    private Rectangle _preFsBounds;
    private System.Windows.Forms.Timer _saveDebounceTimer;
    private System.Windows.Forms.Timer _selfTestTimer;
    private bool _selfTestCompleted = false;
    private string _resolvedUserAgent = "";
    private bool _darkBgVerified = false;
    private string _navigatedSource = "";

    public int SelfTestExitCode { get; private set; }

    internal StudioForm(StudioOptions opts, uint focusMessageId) {
      _opts = opts;
      _focusMessageId = focusMessageId;
      Uri parsed;
      _baseUri = Uri.TryCreate(opts.Url, UriKind.Absolute, out parsed) ? parsed : new Uri("http://127.0.0.1:19420/?desktop=1");
      SelfTestExitCode = 1;

      Text = opts.Title;
      // Material 3 dark surface-dim (#0E1117) initial canvas so zero white flash occurs on launch
      BackColor = Color.FromArgb(14, 17, 23);
      ForeColor = Color.FromArgb(238, 242, 250);
      MinimumSize = new Size(900, 620);
      KeyPreview = true;

      WindowStateData state = WindowStateData.Load(opts.StatePath);
      Size = new Size(state.Width, state.Height);
      if (opts.SelfTest) {
        StartPosition = FormStartPosition.Manual;
        Location = new Point(-32000, -32000);
        ShowInTaskbar = false;
        Opacity = 0.0;
      } else if (state.HasPosition) {
        StartPosition = FormStartPosition.Manual;
        Location = new Point(state.X, state.Y);
      } else {
        StartPosition = FormStartPosition.CenterScreen;
      }
      if (!opts.SelfTest && state.Maximized) {
        WindowState = FormWindowState.Maximized;
      }

      LoadAppIcon();

      _saveDebounceTimer = new System.Windows.Forms.Timer();
      _saveDebounceTimer.Interval = 400;
      _saveDebounceTimer.Tick += delegate {
        _saveDebounceTimer.Stop();
        PersistWindowState();
      };

      Resize += delegate {
        SyncWebViewBounds();
        ScheduleStateSave();
      };
      Move += delegate {
        NotifyWebViewPosition();
        ScheduleStateSave();
      };
      Activated += delegate {
        NotifyWebViewPosition();
      };
      Shown += delegate {
        NativeWin32.ApplyTitlebarTheme(Handle, !_isLightTheme);
        if (!_opts.SelfTest) WritePidFile();
        InitializeWebView2();
      };
      FormClosing += delegate {
        try {
          NativeWin32.RemoveProp(Handle, NativeWin32.WINDOW_PROP_NAME);
        } catch {
          // Non-fatal
        }
        if (!_opts.SelfTest) {
          PersistWindowState();
          RemovePidFile();
        }
        try {
          if (_controller != null) {
            _controller.Close();
            _controller = null;
          }
        } catch {
          // Ignore shutdown race
        }
      };

      if (opts.SelfTest) {
        _selfTestTimer = new System.Windows.Forms.Timer();
        _selfTestTimer.Interval = Math.Max(3000, opts.SelfTestTimeoutMs);
        _selfTestTimer.Tick += delegate {
          _selfTestTimer.Stop();
          FinishSelfTest(false, "Timed out waiting for WebView2 navigation");
        };
        _selfTestTimer.Start();
      }
    }

    protected override void OnHandleCreated(EventArgs e) {
      base.OnHandleCreated(e);
      NativeWin32.ApplyTitlebarTheme(Handle, !_isLightTheme);
      try {
        NativeWin32.SetProp(Handle, NativeWin32.WINDOW_PROP_NAME, new IntPtr(1));
      } catch {
        // Non-fatal
      }
      ApplyWin32Icon();
    }

    protected override void WndProc(ref Message m) {
      if (_focusMessageId != 0 && (uint)m.Msg == _focusMessageId) {
        RestoreAndFocusSelf();
        m.Result = new IntPtr(1);
        return;
      }
      base.WndProc(ref m);
    }

    private void RestoreAndFocusSelf() {
      try {
        if (WindowState == FormWindowState.Minimized || NativeWin32.IsIconic(Handle)) {
          NativeWin32.ShowWindow(Handle, NativeWin32.SW_RESTORE);
          if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        } else {
          NativeWin32.ShowWindow(Handle, NativeWin32.SW_SHOW);
        }
        NativeWin32.BringWindowToTop(Handle);
        NativeWin32.SetForegroundWindow(Handle);
        Activate();
        if (_controller != null) {
          _controller.MoveFocus(0);
        }
      } catch {
        // Non-fatal
      }
    }

    private void LoadAppIcon() {
      try {
        Icon extracted = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        if (extracted != null) Icon = extracted;
      } catch {
        // Fallback to Win32 LoadImage on HandleCreated
      }
    }

    private void ApplyWin32Icon() {
      if (string.IsNullOrEmpty(_opts.IconPath) || !File.Exists(_opts.IconPath)) return;
      try {
        IntPtr hBig = NativeWin32.LoadImage(IntPtr.Zero, _opts.IconPath, NativeWin32.IMAGE_ICON, 48, 48, NativeWin32.LR_LOADFROMFILE);
        IntPtr hSmall = NativeWin32.LoadImage(IntPtr.Zero, _opts.IconPath, NativeWin32.IMAGE_ICON, 16, 16, NativeWin32.LR_LOADFROMFILE);
        if (hBig != IntPtr.Zero) NativeWin32.SendMessage(Handle, NativeWin32.WM_SETICON, new IntPtr(1), hBig);
        if (hSmall != IntPtr.Zero) NativeWin32.SendMessage(Handle, NativeWin32.WM_SETICON, IntPtr.Zero, hSmall);
      } catch {
        // Non-fatal
      }
    }

    private void ScheduleStateSave() {
      if (_opts.SelfTest || _isFullscreen || !IsHandleCreated) return;
      _saveDebounceTimer.Stop();
      _saveDebounceTimer.Start();
    }

    private void PersistWindowState() {
      if (_opts.SelfTest || string.IsNullOrEmpty(_opts.StatePath)) return;
      Rectangle rect = (WindowState == FormWindowState.Normal && !_isFullscreen) ? Bounds : RestoreBounds;
      if (_isFullscreen && _preFsBounds.Width >= 900 && _preFsBounds.Height >= 620) {
        rect = _preFsBounds;
      }
      WindowStateData state = new WindowStateData();
      state.X = rect.X;
      state.Y = rect.Y;
      state.Width = Math.Max(900, rect.Width);
      state.Height = Math.Max(620, rect.Height);
      state.Maximized = (WindowState == FormWindowState.Maximized && !_isFullscreen);
      state.Save(_opts.StatePath);
    }

    private void WritePidFile() {
      if (string.IsNullOrEmpty(_opts.PidPath)) return;
      try {
        string dir = Path.GetDirectoryName(_opts.PidPath);
        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
        string json = string.Format(
          CultureInfo.InvariantCulture,
          "{{\\"pid\\":{0},\\"hwnd\\":{1},\\"startedAt\\":\\"{2}\\"}}\\n",
          Process.GetCurrentProcess().Id,
          Handle.ToInt64(),
          DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture)
        );
        File.WriteAllText(_opts.PidPath, json, new UTF8Encoding(false));
      } catch {
        // Non-fatal
      }
    }

    private void RemovePidFile() {
      if (string.IsNullOrEmpty(_opts.PidPath)) return;
      try {
        if (File.Exists(_opts.PidPath)) File.Delete(_opts.PidPath);
      } catch {
        // Non-fatal
      }
    }

    private void ToggleFullscreen() {
      if (!_isFullscreen) {
        _preFsBorderStyle = FormBorderStyle;
        _preFsWindowState = WindowState;
        _preFsBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        FormBorderStyle = FormBorderStyle.None;
        WindowState = FormWindowState.Normal;
        Bounds = Screen.FromHandle(Handle).Bounds;
        _isFullscreen = true;
      } else {
        _isFullscreen = false;
        FormBorderStyle = _preFsBorderStyle;
        WindowState = FormWindowState.Normal;
        if (_preFsBounds.Width >= 900 && _preFsBounds.Height >= 620) {
          Bounds = _preFsBounds;
        }
        if (_preFsWindowState == FormWindowState.Maximized) {
          WindowState = FormWindowState.Maximized;
        }
        NativeWin32.ApplyTitlebarTheme(Handle, !_isLightTheme);
      }
      SyncWebViewBounds();
    }

    private void SyncWebViewBounds() {
      if (_controller == null) return;
      try {
        RECT r;
        r.Left = 0;
        r.Top = 0;
        r.Right = Math.Max(1, ClientSize.Width);
        r.Bottom = Math.Max(1, ClientSize.Height);
        _controller.put_Bounds(r);
      } catch {
        // Non-fatal
      }
    }

    private void NotifyWebViewPosition() {
      if (_controller == null) return;
      try {
        _controller.NotifyParentWindowPositionChanged();
      } catch {
        // Non-fatal
      }
    }

    private bool IsInternalUri(string uriText) {
      if (string.IsNullOrEmpty(uriText)) return true;
      if (uriText.StartsWith("about:", StringComparison.OrdinalIgnoreCase) ||
          uriText.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ||
          uriText.StartsWith("blob:", StringComparison.OrdinalIgnoreCase)) {
        return true;
      }
      Uri parsed;
      if (!Uri.TryCreate(uriText, UriKind.Absolute, out parsed)) return true;
      if (!string.Equals(parsed.Scheme, "http", StringComparison.OrdinalIgnoreCase) &&
          !string.Equals(parsed.Scheme, "https", StringComparison.OrdinalIgnoreCase)) {
        return false;
      }
      bool isLocalHost = string.Equals(parsed.Host, "127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(parsed.Host, "localhost", StringComparison.OrdinalIgnoreCase);
      return isLocalHost && parsed.Port == _baseUri.Port;
    }

    private static void OpenExternalUrl(string uriText) {
      if (string.IsNullOrEmpty(uriText)) return;
      try {
        ProcessStartInfo psi = new ProcessStartInfo(uriText);
        psi.UseShellExecute = true;
        Process.Start(psi);
      } catch {
        // Non-fatal
      }
    }

    private static string FindEmbeddedWebViewDll(string preferredPath) {
      if (!string.IsNullOrEmpty(preferredPath) && File.Exists(preferredPath)) {
        return preferredPath;
      }
      string archDir = IntPtr.Size == 8 ? "x64" : "x86";
      string[] regLocations = new string[] {
        @"SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        @"SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
      };
      RegistryKey[] hives = new RegistryKey[] { Registry.LocalMachine, Registry.CurrentUser };
      foreach (RegistryKey hive in hives) {
        foreach (string subKeyPath in regLocations) {
          try {
            using (RegistryKey key = hive.OpenSubKey(subKeyPath)) {
              if (key == null) continue;
              string pv = key.GetValue("pv") as string;
              string loc = key.GetValue("location") as string;
              if (!string.IsNullOrEmpty(pv) && !string.IsNullOrEmpty(loc)) {
                string candidate = Path.Combine(loc, pv, "EBWebView", archDir, "EmbeddedBrowserWebView.dll");
                if (File.Exists(candidate)) return candidate;
              }
            }
          } catch {
            // Continue searching
          }
        }
      }

      string[] roots = new string[] {
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "EdgeWebView", "Application"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "EdgeWebView", "Application")
      };
      string bestDll = "";
      Version bestVer = new Version(0, 0, 0, 0);
      foreach (string root in roots) {
        if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
        foreach (string dir in Directory.GetDirectories(root)) {
          string name = Path.GetFileName(dir);
          Version ver;
          if (!Version.TryParse(name, out ver)) continue;
          string candidate = Path.Combine(dir, "EBWebView", archDir, "EmbeddedBrowserWebView.dll");
          if (File.Exists(candidate) && ver >= bestVer) {
            bestVer = ver;
            bestDll = candidate;
          }
        }
      }
      return bestDll;
    }

    private void InitializeWebView2() {
      string dllPath = FindEmbeddedWebViewDll(_opts.WebView2DllPath);
      if (string.IsNullOrEmpty(dllPath)) {
        HandleFatalInitError("Microsoft Edge WebView2 Runtime (EmbeddedBrowserWebView.dll) was not found.");
        return;
      }

      _webViewDllModule = NativeWin32.LoadLibraryEx(dllPath, IntPtr.Zero, NativeWin32.LOAD_WITH_ALTERED_SEARCH_PATH);
      if (_webViewDllModule == IntPtr.Zero) {
        HandleFatalInitError("Failed to load EmbeddedBrowserWebView.dll (Win32 error " + Marshal.GetLastWin32Error() + ").");
        return;
      }

      IntPtr procPtr = NativeWin32.GetProcAddress(_webViewDllModule, "CreateWebViewEnvironmentWithOptionsInternal");
      if (procPtr == IntPtr.Zero) {
        HandleFatalInitError("CreateWebViewEnvironmentWithOptionsInternal export not found in WebView2 runtime.");
        return;
      }

      string userDataDir = _opts.UserDataDir;
      if (string.IsNullOrEmpty(userDataDir)) {
        userDataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AntigravityEnhancedStudio", "webview2-profile");
      }
      try {
        if (!Directory.Exists(userDataDir)) Directory.CreateDirectory(userDataDir);
      } catch {
        // Ignore
      }

      NativeWin32.CreateWebViewEnvironmentWithOptionsInternalDelegate createEnv =
        (NativeWin32.CreateWebViewEnvironmentWithOptionsInternalDelegate)Marshal.GetDelegateForFunctionPointer(
          procPtr,
          typeof(NativeWin32.CreateWebViewEnvironmentWithOptionsInternalDelegate));

      EnvCompletedHandler envHandler = new EnvCompletedHandler(this);
      _comHandlers.Add(envHandler);

      // runtimeType 0 = Evergreen installed WebView2 Runtime
      int hr = createEnv(false, 0, userDataDir, IntPtr.Zero, envHandler);
      if (hr < 0) {
        HandleFatalInitError("CreateWebViewEnvironmentWithOptionsInternal failed: 0x" + hr.ToString("X8"));
      }
    }

    internal void OnEnvironmentCreated(int errorCode, ICoreWebView2Environment env) {
      if (errorCode < 0 || env == null) {
        HandleFatalInitError("WebView2 environment creation failed: 0x" + errorCode.ToString("X8"));
        return;
      }
      _env = env;
      CtrlCompletedHandler ctrlHandler = new CtrlCompletedHandler(this);
      _comHandlers.Add(ctrlHandler);
      int hr = _env.CreateCoreWebView2Controller(Handle, ctrlHandler);
      if (hr < 0) {
        HandleFatalInitError("CreateCoreWebView2Controller failed: 0x" + hr.ToString("X8"));
      }
    }

    internal void OnControllerCreated(int errorCode, ICoreWebView2Controller controller) {
      if (errorCode < 0 || controller == null) {
        HandleFatalInitError("WebView2 controller creation failed: 0x" + errorCode.ToString("X8"));
        return;
      }
      _controller = controller;

      // Apply #0E1117 Material 3 dark surface WebView2 background immediately so zero white flash occurs
      try {
        ICoreWebView2Controller2 ctrl2 = controller as ICoreWebView2Controller2;
        if (ctrl2 != null) {
          COREWEBVIEW2_COLOR bg;
          bg.A = 255;
          bg.R = 14;
          bg.G = 17;
          bg.B = 23;
          int bgHr = ctrl2.put_DefaultBackgroundColor(bg);
          COREWEBVIEW2_COLOR readBack;
          if (bgHr == 0 && ctrl2.get_DefaultBackgroundColor(out readBack) == 0) {
            _darkBgVerified = (readBack.R == 14 && readBack.G == 17 && readBack.B == 23);
          }
        }
      } catch {
        // Non-fatal
      }

      ICoreWebView2 webview;
      int hr = _controller.get_CoreWebView2(out webview);
      if (hr < 0 || webview == null) {
        HandleFatalInitError("get_CoreWebView2 failed: 0x" + hr.ToString("X8"));
        return;
      }
      _webview = webview;

      // Configure native app settings (zero browser chrome) + custom User-Agent token
      try {
        ICoreWebView2Settings settings;
        if (_webview.get_Settings(out settings) == 0 && settings != null) {
          settings.put_IsScriptEnabled(1);
          settings.put_IsWebMessageEnabled(1);
          settings.put_AreDefaultScriptDialogsEnabled(1);
          settings.put_IsStatusBarEnabled(0);
          settings.put_AreDevToolsEnabled(_opts.DevTools ? 1 : 0);
          settings.put_AreDefaultContextMenusEnabled(0);
          settings.put_IsZoomControlEnabled(0);
          settings.put_IsBuiltInErrorPageEnabled(0);
          ICoreWebView2Settings2 settings2 = settings as ICoreWebView2Settings2;
          if (settings2 != null) {
            string currentUa;
            if (settings2.get_UserAgent(out currentUa) == 0 && !string.IsNullOrEmpty(currentUa)) {
              string nextUa = currentUa.IndexOf("AntigravityEnhancedDesktop/", StringComparison.OrdinalIgnoreCase) >= 0
                ? currentUa
                : (currentUa + " AntigravityEnhancedDesktop/1.0");
              if (settings2.put_UserAgent(nextUa) == 0) {
                _resolvedUserAgent = nextUa;
              }
            }
          }
        }
      } catch {
        // Non-fatal
      }

      // Wire native event handlers (retained in _comHandlers for GC safety)
      try {
        long token;
        NewWindowHandler newWinHandler = new NewWindowHandler(this);
        _comHandlers.Add(newWinHandler);
        _webview.add_NewWindowRequested(newWinHandler, out token);

        NavStartingHandler navStartHandler = new NavStartingHandler(this);
        _comHandlers.Add(navStartHandler);
        _webview.add_NavigationStarting(navStartHandler, out token);

        NavCompletedHandler navDoneHandler = new NavCompletedHandler(this);
        _comHandlers.Add(navDoneHandler);
        _webview.add_NavigationCompleted(navDoneHandler, out token);

        AccelKeyHandler accelHandler = new AccelKeyHandler(this);
        _comHandlers.Add(accelHandler);
        _controller.add_AcceleratorKeyPressed(accelHandler, out token);

        WebMessageHandler msgHandler = new WebMessageHandler(this);
        _comHandlers.Add(msgHandler);
        _webview.add_WebMessageReceived(msgHandler, out token);
      } catch {
        // Non-fatal
      }

      SyncWebViewBounds();
      _controller.put_IsVisible(1);
      _webview.Navigate(_opts.Url);
    }

    internal void OnNewWindowRequested(ICoreWebView2NewWindowRequestedEventArgs args) {
      if (args == null) return;
      try {
        string uri;
        args.get_Uri(out uri);
        args.put_Handled(1);
        if (string.IsNullOrEmpty(uri)) return;
        if (IsInternalUri(uri)) {
          if (_webview != null) _webview.Navigate(uri);
        } else {
          OpenExternalUrl(uri);
        }
      } catch {
        // Non-fatal
      }
    }

    internal void OnNavigationStarting(ICoreWebView2NavigationStartingEventArgs args) {
      if (args == null) return;
      try {
        string uri;
        args.get_Uri(out uri);
        if (!string.IsNullOrEmpty(uri) && !IsInternalUri(uri)) {
          args.put_Cancel(1);
          OpenExternalUrl(uri);
        }
      } catch {
        // Non-fatal
      }
    }

    internal void OnNavigationCompleted(ICoreWebView2NavigationCompletedEventArgs args) {
      if (!_opts.SelfTest || _selfTestCompleted) return;
      int ok = 0;
      int errStatus = 0;
      try {
        if (args != null) {
          args.get_IsSuccess(out ok);
          args.get_WebErrorStatus(out errStatus);
        }
        if (_webview != null) {
          string src;
          if (_webview.get_Source(out src) == 0 && src != null) _navigatedSource = src;
        }
      } catch {
        // Ignore
      }
      FinishSelfTest(ok != 0, ok != 0 ? "ok" : ("WebErrorStatus=" + errStatus));
    }

    internal void OnWebMessageReceived(ICoreWebView2WebMessageReceivedEventArgs args) {
      if (args == null) return;
      try {
        string raw = null;
        if (args.TryGetWebMessageAsString(out raw) != 0 || string.IsNullOrEmpty(raw)) {
          args.get_WebMessageAsJson(out raw);
        }
        if (string.IsNullOrEmpty(raw)) return;
        if (raw.IndexOf("studio-theme", StringComparison.OrdinalIgnoreCase) >= 0) {
          bool isLight = raw.IndexOf("light", StringComparison.OrdinalIgnoreCase) >= 0;
          BeginInvoke(new Action(delegate {
            _isLightTheme = isLight;
            BackColor = isLight ? Color.FromArgb(247, 249, 255) : Color.FromArgb(14, 17, 23);
            NativeWin32.ApplyTitlebarTheme(Handle, !isLight);
            try {
              ICoreWebView2Controller2 ctrl2 = _controller as ICoreWebView2Controller2;
              if (ctrl2 != null) {
                COREWEBVIEW2_COLOR bg;
                bg.A = 255;
                bg.R = isLight ? (byte)247 : (byte)14;
                bg.G = isLight ? (byte)249 : (byte)17;
                bg.B = isLight ? (byte)255 : (byte)23;
                ctrl2.put_DefaultBackgroundColor(bg);
              }
            } catch {
              // Non-fatal
            }
          }));
        }
      } catch {
        // Non-fatal
      }
    }

    internal void OnAcceleratorKeyPressed(ICoreWebView2AcceleratorKeyPressedEventArgs args) {
      if (args == null) return;
      try {
        int kind;
        uint vk;
        args.get_KeyEventKind(out kind);
        args.get_VirtualKey(out vk);
        // 0 = KeyDown, 2 = SystemKeyDown
        if (kind != 0 && kind != 2) return;

        bool ctrl = (NativeWin32.GetKeyState(NativeWin32.VK_CONTROL) & 0x8000) != 0;
        bool shift = (NativeWin32.GetKeyState(NativeWin32.VK_SHIFT) & 0x8000) != 0;
        bool alt = (NativeWin32.GetKeyState(NativeWin32.VK_MENU) & 0x8000) != 0;

        if (vk == NativeWin32.VK_F11) {
          args.put_Handled(1);
          BeginInvoke(new Action(ToggleFullscreen));
          return;
        }
        if (vk == NativeWin32.VK_ESCAPE && _isFullscreen) {
          args.put_Handled(1);
          BeginInvoke(new Action(ToggleFullscreen));
          return;
        }
        // Suppress browser-style chrome keys (find, refresh, devtools, history back/forward)
        if (vk == NativeWin32.VK_F3 || vk == NativeWin32.VK_F5) {
          args.put_Handled(1);
          return;
        }
        if (vk == NativeWin32.VK_F12 && !_opts.DevTools) {
          args.put_Handled(1);
          return;
        }
        if (alt && (vk == NativeWin32.VK_LEFT || vk == NativeWin32.VK_RIGHT)) {
          args.put_Handled(1);
          return;
        }
        if (ctrl) {
          if (vk == NativeWin32.VK_R && shift) {
            args.put_Handled(1);
            if (_webview != null) _webview.Reload();
            return;
          }
          if (vk == NativeWin32.VK_L || vk == NativeWin32.VK_P || vk == NativeWin32.VK_S ||
              vk == NativeWin32.VK_U || vk == NativeWin32.VK_F || vk == NativeWin32.VK_G ||
              vk == NativeWin32.VK_H || vk == NativeWin32.VK_J || vk == NativeWin32.VK_N ||
              vk == NativeWin32.VK_O || vk == NativeWin32.VK_T || vk == NativeWin32.VK_R ||
              vk == NativeWin32.VK_OEM_PLUS || vk == NativeWin32.VK_OEM_MINUS ||
              vk == NativeWin32.VK_ADD || vk == NativeWin32.VK_SUBTRACT ||
              vk == NativeWin32.VK_0 || vk == NativeWin32.VK_NUMPAD0) {
            args.put_Handled(1);
            return;
          }
          if (shift && !_opts.DevTools && (vk == NativeWin32.VK_I || vk == NativeWin32.VK_J || vk == NativeWin32.VK_C)) {
            args.put_Handled(1);
            return;
          }
        }
      } catch {
        // Non-fatal
      }
    }

    private void FinishSelfTest(bool ok, string reason) {
      if (_selfTestCompleted) return;
      _selfTestCompleted = true;
      SelfTestExitCode = ok ? 0 : 2;
      if (_selfTestTimer != null) _selfTestTimer.Stop();
      if (!string.IsNullOrEmpty(_opts.SelfTestOut)) {
        try {
          string safeReason = (reason ?? "").Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
          string safeSrc = (_navigatedSource ?? "").Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
          string safeUa = (_resolvedUserAgent ?? "").Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
          string json = string.Format(
            CultureInfo.InvariantCulture,
            "{{\\"ok\\":{0},\\"reason\\":\\"{1}\\",\\"source\\":\\"{2}\\",\\"darkBgVerified\\":{3},\\"hasDesktopUa\\":{4},\\"userAgent\\":\\"{5}\\"}}\\n",
            ok ? "true" : "false",
            safeReason,
            safeSrc,
            _darkBgVerified ? "true" : "false",
            (_resolvedUserAgent.IndexOf("AntigravityEnhancedDesktop/1.0", StringComparison.OrdinalIgnoreCase) >= 0) ? "true" : "false",
            safeUa
          );
          File.WriteAllText(_opts.SelfTestOut, json, new UTF8Encoding(false));
        } catch {
          // Ignore
        }
      }
      BeginInvoke(new Action(Close));
    }

    private void HandleFatalInitError(string message) {
      if (_opts.SelfTest) {
        FinishSelfTest(false, message);
        return;
      }
      Label lbl = new Label();
      lbl.Dock = DockStyle.Fill;
      lbl.TextAlign = ContentAlignment.MiddleCenter;
      lbl.ForeColor = Color.FromArgb(242, 139, 130);
      lbl.BackColor = Color.FromArgb(14, 17, 23);
      lbl.Font = new Font("Segoe UI", 10.5f, FontStyle.Regular);
      lbl.Text = "Antigravity Enhanced could not initialize WebView2.\\n\\n" + message;
      Controls.Add(lbl);
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class EnvCompletedHandler : ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
      private readonly StudioForm _owner;
      internal EnvCompletedHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(int errorCode, ICoreWebView2Environment createdEnvironment) {
        _owner.OnEnvironmentCreated(errorCode, createdEnvironment);
        return 0;
      }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class CtrlCompletedHandler : ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
      private readonly StudioForm _owner;
      internal CtrlCompletedHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(int errorCode, ICoreWebView2Controller createdController) {
        _owner.OnControllerCreated(errorCode, createdController);
        return 0;
      }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class NewWindowHandler : ICoreWebView2NewWindowRequestedEventHandler {
      private readonly StudioForm _owner;
      internal NewWindowHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(ICoreWebView2 sender, ICoreWebView2NewWindowRequestedEventArgs args) {
        _owner.OnNewWindowRequested(args);
        return 0;
      }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class NavStartingHandler : ICoreWebView2NavigationStartingEventHandler {
      private readonly StudioForm _owner;
      internal NavStartingHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(ICoreWebView2 sender, ICoreWebView2NavigationStartingEventArgs args) {
        _owner.OnNavigationStarting(args);
        return 0;
      }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class NavCompletedHandler : ICoreWebView2NavigationCompletedEventHandler {
      private readonly StudioForm _owner;
      internal NavCompletedHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(ICoreWebView2 sender, ICoreWebView2NavigationCompletedEventArgs args) {
        _owner.OnNavigationCompleted(args);
        return 0;
      }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class AccelKeyHandler : ICoreWebView2AcceleratorKeyPressedEventHandler {
      private readonly StudioForm _owner;
      internal AccelKeyHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(ICoreWebView2Controller sender, ICoreWebView2AcceleratorKeyPressedEventArgs args) {
        _owner.OnAcceleratorKeyPressed(args);
        return 0;
      }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class WebMessageHandler : ICoreWebView2WebMessageReceivedEventHandler {
      private readonly StudioForm _owner;
      internal WebMessageHandler(StudioForm owner) { _owner = owner; }
      public int Invoke(ICoreWebView2 sender, ICoreWebView2WebMessageReceivedEventArgs args) {
        _owner.OnWebMessageReceived(args);
        return 0;
      }
    }
  }

  internal static class Program {
    private static string SearchRepoRootFrom(string startDir, int maxDepth) {
      try {
        string dir = startDir;
        for (int i = 0; i < maxDepth && !string.IsNullOrEmpty(dir); i++) {
          if (File.Exists(Path.Combine(dir, "cli", "studio.mjs"))) {
            return dir;
          }
          DirectoryInfo parent = Directory.GetParent(dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
          dir = parent != null ? parent.FullName : null;
        }
      } catch {
        // Non-fatal
      }
      return "";
    }

    private static string FindRepoRoot() {
      string fromBase = SearchRepoRootFrom(AppDomain.CurrentDomain.BaseDirectory, 6);
      if (!string.IsNullOrEmpty(fromBase)) return fromBase;
      return SearchRepoRootFrom(Environment.CurrentDirectory, 4);
    }

    private static int ReadConfiguredStudioPort(string dataDir, int fallbackPort) {
      try {
        if (string.IsNullOrEmpty(dataDir)) return fallbackPort;
        string cfgPath = Path.Combine(dataDir, "config.json");
        if (!File.Exists(cfgPath)) return fallbackPort;
        string text = File.ReadAllText(cfgPath, Encoding.UTF8);
        Match m = Regex.Match(text, "\\"studioPort\\"\\\\s*:\\\\s*(\\\\d+)");
        int parsedPort;
        if (m.Success && int.TryParse(m.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedPort)) {
          if (parsedPort >= 1024 && parsedPort <= 65535) return parsedPort;
        }
      } catch {
        // Fallback to default port
      }
      return fallbackPort;
    }

    private static void ResolveStandaloneDefaults(StudioOptions opts) {
      string repoRoot = FindRepoRoot();
      if (!string.IsNullOrEmpty(repoRoot)) {
        string dataDir = Path.Combine(repoRoot, ".atelier-data");
        if (!opts.UrlExplicit) {
          int cfgPort = ReadConfiguredStudioPort(dataDir, 19420);
          opts.Url = string.Format(CultureInfo.InvariantCulture, "http://127.0.0.1:{0}/?desktop=1", cfgPort);
        }
        if (string.IsNullOrEmpty(opts.UserDataDir)) opts.UserDataDir = Path.Combine(dataDir, "webview2-profile");
        if (string.IsNullOrEmpty(opts.StatePath)) opts.StatePath = Path.Combine(dataDir, "desktop-window.json");
        if (string.IsNullOrEmpty(opts.PidPath)) opts.PidPath = Path.Combine(dataDir, "desktop-app.pid");
        if (string.IsNullOrEmpty(opts.IconPath)) opts.IconPath = Path.Combine(dataDir, "bin", "antigravity-studio.ico");
      }
    }

    private static string FindNodeExe() {
      try {
        string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string part in pathEnv.Split(';')) {
          string p = (part ?? "").Trim().Trim('"');
          if (string.IsNullOrEmpty(p)) continue;
          string candidate = Path.Combine(p, "node.exe");
          if (File.Exists(candidate)) return candidate;
        }
      } catch { }
      string[] fallbacks = new string[] {
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe"),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "scoop", "shims", "node.exe")
      };
      foreach (string f in fallbacks) {
        if (!string.IsNullOrEmpty(f) && File.Exists(f)) return f;
      }
      return "node.exe";
    }

    private static bool CheckStudioHealthy(Uri baseUri) {
      try {
        string healthUrl = string.Format(CultureInfo.InvariantCulture, "http://127.0.0.1:{0}/api/health", baseUri.Port);
        HttpWebRequest req = (HttpWebRequest)WebRequest.Create(healthUrl);
        req.Method = "GET";
        req.Timeout = 280;
        req.ReadWriteTimeout = 280;
        req.Proxy = null;
        using (HttpWebResponse res = (HttpWebResponse)req.GetResponse()) {
          return ((int)res.StatusCode >= 200 && (int)res.StatusCode < 300);
        }
      } catch {
        return false;
      }
    }

    private static void EnsureStudioBackendRunning(StudioOptions opts) {
      ResolveStandaloneDefaults(opts);
      Uri baseUri;
      if (!Uri.TryCreate(opts.Url, UriKind.Absolute, out baseUri)) {
        baseUri = new Uri("http://127.0.0.1:19420/?desktop=1");
      }
      if (CheckStudioHealthy(baseUri)) return;
      string repoRoot = FindRepoRoot();
      if (string.IsNullOrEmpty(repoRoot)) return;
      string studioScript = Path.Combine(repoRoot, "cli", "studio.mjs");
      if (!File.Exists(studioScript)) return;
      try {
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = FindNodeExe();
        psi.Arguments = string.Format(CultureInfo.InvariantCulture, "\\"{0}\\" --port {1}", studioScript, baseUri.Port);
        psi.WorkingDirectory = repoRoot;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        Process.Start(psi);
      } catch {
        return;
      }
      DateTime deadline = DateTime.UtcNow.AddMilliseconds(8000);
      int attempts = 0;
      while (DateTime.UtcNow < deadline) {
        Thread.Sleep(attempts < 25 ? 80 : 150);
        attempts++;
        if (CheckStudioHealthy(baseUri)) break;
      }
    }

    private static bool HasArgKey(string[] args, string key) {
      for (int i = 0; i < args.Length; i++) {
        if (string.Equals(args[i], key, StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) return true;
        if (args[i].StartsWith(key + "=", StringComparison.OrdinalIgnoreCase)) return true;
      }
      return false;
    }

    private static string GetArg(string[] args, string key, string fallback) {
      for (int i = 0; i < args.Length; i++) {
        if (string.Equals(args[i], key, StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) {
          return args[i + 1];
        }
        if (args[i].StartsWith(key + "=", StringComparison.OrdinalIgnoreCase)) {
          return args[i].Substring(key.Length + 1);
        }
      }
      return fallback;
    }

    private static bool HasFlag(string[] args, string key) {
      foreach (string a in args) {
        if (string.Equals(a, key, StringComparison.OrdinalIgnoreCase)) return true;
      }
      return false;
    }

    private static bool IsKnownStudioProcessName(string procName, string selfProcName) {
      if (string.IsNullOrEmpty(procName)) return false;
      return string.Equals(procName, selfProcName, StringComparison.OrdinalIgnoreCase) ||
             string.Equals(procName, "Antigravity Enhanced", StringComparison.OrdinalIgnoreCase) ||
             string.Equals(procName, "AntigravityEnhancedStudio", StringComparison.OrdinalIgnoreCase);
    }

    private static IntPtr TryFindExistingWindowOnce(StudioOptions opts, int selfPid, string selfProcName, out int foundPid) {
      foundPid = 0;

      // 1. Direct HWND/PID lookup from desktop-app.pid
      if (!string.IsNullOrEmpty(opts.PidPath) && File.Exists(opts.PidPath)) {
        try {
          string raw = File.ReadAllText(opts.PidPath, Encoding.UTF8);
          Match pm = Regex.Match(raw, "\\"pid\\"\\\\s*:\\\\s*(\\\\d+)");
          Match hm = Regex.Match(raw, "\\"hwnd\\"\\\\s*:\\\\s*(-?\\\\d+)");
          int filePid;
          long fileHwnd;
          if (pm.Success && hm.Success &&
              int.TryParse(pm.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out filePid) &&
              long.TryParse(hm.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out fileHwnd) &&
              filePid > 0 && filePid != selfPid && fileHwnd != 0) {
            IntPtr h = new IntPtr(fileHwnd);
            if (NativeWin32.IsWindow(h)) {
              uint ownerPid;
              NativeWin32.GetWindowThreadProcessId(h, out ownerPid);
              if ((int)ownerPid == filePid) {
                foundPid = filePid;
                return h;
              }
            }
          }
        } catch {
          // Continue to FindWindow/EnumWindows
        }
      }

      // 2. Fast FindWindow lookup across known native window titles
      string[] titles = new string[] {
        opts.Title,
        "Antigravity Enhanced",
        "Enhanced",
        "Antigravity Enhanced \\u2014 Config Studio"
      };
      foreach (string candidateTitle in titles) {
        if (string.IsNullOrEmpty(candidateTitle)) continue;
        IntPtr h = NativeWin32.FindWindow(null, candidateTitle);
        if (h != IntPtr.Zero && NativeWin32.IsWindow(h)) {
          uint pid;
          NativeWin32.GetWindowThreadProcessId(h, out pid);
          if (pid != 0 && (int)pid != selfPid) {
            bool hasProp = NativeWin32.GetProp(h, NativeWin32.WINDOW_PROP_NAME) != IntPtr.Zero;
            if (hasProp) {
              foundPid = (int)pid;
              return h;
            }
            try {
              using (Process p = Process.GetProcessById((int)pid)) {
                if (IsKnownStudioProcessName(p.ProcessName, selfProcName)) {
                  foundPid = (int)pid;
                  return h;
                }
              }
            } catch { }
          }
        }
      }

      // 3. EnumWindows scan matching custom Win32 window property OR known studio binary names
      IntPtr found = IntPtr.Zero;
      int matchedPid = 0;
      NativeWin32.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
        uint pid;
        NativeWin32.GetWindowThreadProcessId(hWnd, out pid);
        if (pid == 0 || (int)pid == selfPid) return true;
        if (NativeWin32.GetProp(hWnd, NativeWin32.WINDOW_PROP_NAME) != IntPtr.Zero) {
          found = hWnd;
          matchedPid = (int)pid;
          return false;
        }
        int len = NativeWin32.GetWindowTextLength(hWnd);
        if (len <= 0) return true;
        StringBuilder sb = new StringBuilder(len + 2);
        NativeWin32.GetWindowText(hWnd, sb, sb.Capacity);
        string text = sb.ToString();
        bool titleMatch = string.Equals(text, opts.Title, StringComparison.OrdinalIgnoreCase) ||
                          string.Equals(text, "Enhanced", StringComparison.OrdinalIgnoreCase) ||
                          text.IndexOf("Antigravity Enhanced", StringComparison.OrdinalIgnoreCase) >= 0;
        if (!titleMatch) return true;
        try {
          using (Process p = Process.GetProcessById((int)pid)) {
            if (IsKnownStudioProcessName(p.ProcessName, selfProcName)) {
              found = hWnd;
              matchedPid = (int)pid;
              return false;
            }
          }
        } catch {
          // Ignore exited process
        }
        return true;
      }, IntPtr.Zero);

      foundPid = matchedPid;
      return found;
    }

    private static void FocusExistingInstance(StudioOptions opts, uint focusMsg) {
      int selfPid = Process.GetCurrentProcess().Id;
      string selfProcName = Process.GetCurrentProcess().ProcessName;
      IntPtr found = IntPtr.Zero;
      int foundPid = 0;

      for (int attempt = 0; attempt < 5; attempt++) {
        found = TryFindExistingWindowOnce(opts, selfPid, selfProcName, out foundPid);
        if (found != IntPtr.Zero && NativeWin32.IsWindow(found)) break;
        Thread.Sleep(80);
      }

      if (found != IntPtr.Zero && NativeWin32.IsWindow(found)) {
        if (foundPid > 0) NativeWin32.AllowSetForegroundWindow(foundPid);
        if (NativeWin32.IsIconic(found)) {
          NativeWin32.ShowWindow(found, NativeWin32.SW_RESTORE);
        } else {
          NativeWin32.ShowWindow(found, NativeWin32.SW_SHOW);
        }
        NativeWin32.BringWindowToTop(found);
        if (!NativeWin32.SetForegroundWindow(found)) {
          IntPtr fg = NativeWin32.GetForegroundWindow();
          uint fgPid;
          uint fgThread = fg != IntPtr.Zero ? NativeWin32.GetWindowThreadProcessId(fg, out fgPid) : 0;
          uint curThread = NativeWin32.GetCurrentThreadId();
          uint targetPid;
          uint targetThread = NativeWin32.GetWindowThreadProcessId(found, out targetPid);
          bool attachedFg = false;
          bool attachedTarget = false;
          try {
            if (fgThread != 0 && fgThread != curThread) {
              attachedFg = NativeWin32.AttachThreadInput(curThread, fgThread, true);
            }
            if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) {
              attachedTarget = NativeWin32.AttachThreadInput(curThread, targetThread, true);
            }
            NativeWin32.BringWindowToTop(found);
            NativeWin32.SetForegroundWindow(found);
          } finally {
            if (attachedTarget) NativeWin32.AttachThreadInput(curThread, targetThread, false);
            if (attachedFg) NativeWin32.AttachThreadInput(curThread, fgThread, false);
          }
        }
        if (focusMsg != 0) {
          NativeWin32.PostMessage(found, focusMsg, IntPtr.Zero, IntPtr.Zero);
        }
      } else if (focusMsg != 0) {
        NativeWin32.PostMessage(NativeWin32.HWND_BROADCAST, focusMsg, IntPtr.Zero, IntPtr.Zero);
      }
    }

    [STAThread]
    public static int Main(string[] args) {
      try {
        NativeWin32.SetCurrentProcessExplicitAppUserModelID(NativeWin32.APP_USER_MODEL_ID);
      } catch {
        // Non-fatal
      }
      try {
        if (!NativeWin32.SetProcessDpiAwarenessContext(NativeWin32.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) {
          NativeWin32.SetProcessDPIAware();
        }
      } catch {
        try { NativeWin32.SetProcessDPIAware(); } catch { }
      }

      StudioOptions opts = new StudioOptions();
      opts.UrlExplicit = HasArgKey(args, "--url");
      opts.Url = GetArg(args, "--url", opts.Url);
      opts.UserDataDir = GetArg(args, "--user-data-dir", "");
      opts.StatePath = GetArg(args, "--state", "");
      opts.PidPath = GetArg(args, "--pid-file", "");
      opts.IconPath = GetArg(args, "--icon", "");
      opts.WebView2DllPath = GetArg(args, "--webview2-dll", "");
      opts.MutexName = GetArg(args, "--mutex", opts.MutexName);
      opts.Title = GetArg(args, "--title", opts.Title);
      opts.DevTools = HasFlag(args, "--devtools");
      opts.SelfTest = HasFlag(args, "--self-test");
      opts.SelfTestOut = GetArg(args, "--self-test-out", "");
      int timeoutVal;
      if (int.TryParse(GetArg(args, "--timeout", "12000"), out timeoutVal)) {
        opts.SelfTestTimeoutMs = Math.Max(3000, Math.Min(30000, timeoutVal));
      }

      uint focusMsg = NativeWin32.RegisterWindowMessage("AntigravityEnhancedStudio_FocusWindow");

      if (!opts.SelfTest) {
        ResolveStandaloneDefaults(opts);
        bool createdNew;
        using (Mutex mutex = new Mutex(true, opts.MutexName, out createdNew)) {
          if (!createdNew) {
            FocusExistingInstance(opts, focusMsg);
            return 0;
          }
          EnsureStudioBackendRunning(opts);
          Application.EnableVisualStyles();
          Application.SetCompatibleTextRenderingDefault(false);
          using (StudioForm form = new StudioForm(opts, focusMsg)) {
            Application.Run(form);
          }
          GC.KeepAlive(mutex);
          return 0;
        }
      }

      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      using (StudioForm testForm = new StudioForm(opts, focusMsg)) {
        Application.Run(testForm);
        return testForm.SelfTestExitCode;
      }
    }
  }
}
`;

export const NATIVE_HOST_SOURCE_HASH = crypto
  .createHash('sha256')
  .update(NATIVE_HOST_CS_SOURCE)
  .update('\0')
  .update(ICON_DESIGN_VERSION)
  .digest('hex')
  .slice(0, 16);

function compareSemverStrings(a, b) {
  const pa = String(a || '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const DEFAULT_REPO_DATA_DIR = path.resolve(REPO_ROOT, '.atelier-data');

/**
 * Returns true when the resolved dataDir is the repository's default .atelier-data directory.
 */
export function isDefaultRepoDataDir(dataDir) {
  if (!dataDir) return true;
  const resolved = path.resolve(String(dataDir));
  if (process.platform === 'win32') {
    return resolved.toLowerCase() === DEFAULT_REPO_DATA_DIR.toLowerCase();
  }
  return resolved === DEFAULT_REPO_DATA_DIR;
}

/**
 * Resolves all desktop-app artifact paths cleanly under the resolved dataDir.
 */
export function getDesktopPaths(options = {}) {
  const platform = options.platform ?? process.platform;
  const dataDir = resolveDataDir(options);
  const binDir = path.join(dataDir, 'bin');
  const defaultRepoData = isDefaultRepoDataDir(options.dataDir ?? dataDir);
  const icoPath = path.join(binDir, 'antigravity-studio.ico');
  const pngIconPath = path.join(binDir, 'antigravity-studio.png');
  const icnsIconPath = path.join(binDir, 'antigravity-studio.icns');
  const appBundlePath = path.join(binDir, MAC_APP_BUNDLE_NAME);

  let binaryPath = path.join(binDir, STUDIO_BINARY_NAME);
  let distBinaryPath = defaultRepoData ? path.join(REPO_ROOT, 'dist', DIST_BINARY_NAME) : null;
  let iconPath = icoPath;

  if (platform === 'darwin') {
    binaryPath = path.join(appBundlePath, 'Contents', 'MacOS', MAC_EXECUTABLE_NAME);
    distBinaryPath = defaultRepoData ? path.join(REPO_ROOT, 'dist', MAC_APP_BUNDLE_NAME) : null;
    iconPath = icnsIconPath;
  } else if (platform === 'linux') {
    binaryPath = path.join(binDir, LINUX_LAUNCHER_NAME);
    distBinaryPath = defaultRepoData ? path.join(REPO_ROOT, 'dist', LINUX_LAUNCHER_NAME) : null;
    iconPath = pngIconPath;
  }

  return {
    platform,
    dataDir,
    binDir,
    isDefaultDataDir: defaultRepoData,
    binaryPath,
    distBinaryPath,
    appBundlePath,
    sourceHashPath: path.join(binDir, 'AntigravityEnhancedStudio.sha256'),
    macSourceHashPath: path.join(binDir, 'AntigravityEnhancedStudio.macos.sha256'),
    iconPath,
    icoPath,
    pngIconPath,
    icnsIconPath,
    statePath: path.join(dataDir, 'desktop-window.json'),
    pidPath: path.join(dataDir, 'desktop-app.pid'),
    webView2ProfileDir: path.join(dataDir, 'webview2-profile'),
    edgeProfileDir: path.join(dataDir, 'edge-app-profile'),
    chromiumProfileDir: path.join(dataDir, 'chromium-app-profile'),
  };
}

/**
 * Finds Windows built-in .NET Framework 4.x csc.exe compiler (prefers 64-bit Framework64).
 */
export function findCscCompiler(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return '';
  if (typeof options.cscPath === 'string') return options.cscPath;
  const env = options.env || process.env;
  const winDir = env.WINDIR || env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // Ignore inaccessible path
    }
  }
  return '';
}

/**
 * Finds the installed Microsoft Edge WebView2 Runtime EmbeddedBrowserWebView.dll.
 */
export function findWebView2Runtime(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') {
    return { available: false, version: '', dllPath: '', runtimeDir: '', arch: '' };
  }
  if (options.webView2DllPath !== undefined) {
    const p = String(options.webView2DllPath || '');
    return {
      available: Boolean(p),
      version: options.webView2Version || (p ? 'custom' : ''),
      dllPath: p,
      runtimeDir: p ? path.dirname(p) : '',
      arch: p.toLowerCase().includes('\\x86\\') ? 'x86' : 'x64',
    };
  }

  const env = options.env || process.env;
  const arch = (options.arch || process.arch) === 'ia32' ? 'x86' : 'x64';
  const roots = options.searchRoots || [
    path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'EdgeWebView', 'Application'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'EdgeWebView', 'Application'),
    path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'EdgeWebView', 'Application'),
  ];

  let best = null;
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || !/^\d+\.\d+\.\d+\.\d+$/.test(ent.name)) continue;
      const dllPath = path.join(root, ent.name, 'EBWebView', arch, 'EmbeddedBrowserWebView.dll');
      if (!fs.existsSync(dllPath)) continue;
      if (!best || compareSemverStrings(ent.name, best.version) > 0) {
        best = {
          available: true,
          version: ent.name,
          dllPath,
          runtimeDir: path.join(root, ent.name),
          arch,
        };
      }
    }
  }

  return best || { available: false, version: '', dllPath: '', runtimeDir: '', arch };
}

/**
 * Finds Microsoft Edge desktop executable for graceful --app fallback if WebView2/csc is unavailable.
 */
export function findEdgeExecutable(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return '';
  if (typeof options.edgePath === 'string') return options.edgePath;
  const env = options.env || process.env;
  const candidates = [
    path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // Ignore
    }
  }
  return '';
}

function isBinaryHashUpToDate(paths) {
  try {
    if (!fs.existsSync(paths.binaryPath) || !fs.existsSync(paths.sourceHashPath)) return false;
    const stat = fs.statSync(paths.binaryPath);
    if (stat.size < 8192) return false;
    const currentHash = fs.readFileSync(paths.sourceHashPath, 'utf8').trim();
    return currentHash === NATIVE_HOST_SOURCE_HASH;
  } catch {
    return false;
  }
}

function isMacBinaryHashUpToDate(paths) {
  try {
    if (!fs.existsSync(paths.binaryPath) || !fs.existsSync(paths.macSourceHashPath)) return false;
    const currentHash = fs.readFileSync(paths.macSourceHashPath, 'utf8').trim();
    return currentHash === NATIVE_HOST_SWIFT_HASH;
  } catch {
    return false;
  }
}

/**
 * Probes desktop host capabilities across Windows, macOS, and Linux and selects the best launch mode.
 */
export function detectDesktopCapabilities(options = {}) {
  const platform = options.platform ?? process.platform;
  const paths = getDesktopPaths({ ...options, platform });
  const cscPath = findCscCompiler({ ...options, platform });
  const webView2 = findWebView2Runtime({ ...options, platform });
  const edgePath = findEdgeExecutable({ ...options, platform });
  const swiftcPath = findSwiftCompiler({ ...options, platform });
  const chromiumPath = findChromiumAppBrowser({ ...options, platform });
  const binaryExists = fs.existsSync(paths.binaryPath);
  const distBinaryExists = Boolean(paths.distBinaryPath && fs.existsSync(paths.distBinaryPath));
  const binaryUpToDate = platform === 'darwin' ? isMacBinaryHashUpToDate(paths) : isBinaryHashUpToDate(paths);
  const iconExists = fs.existsSync(paths.iconPath);

  const canUseNativeWebView2 =
    platform === 'win32' && webView2.available && (Boolean(cscPath) || binaryExists || distBinaryExists);
  const canUseEdgeApp = platform === 'win32' && Boolean(edgePath);
  const canUseMacWkWebView = platform === 'darwin' && (Boolean(swiftcPath) || binaryUpToDate);
  const canUseChromiumApp = (platform === 'darwin' || platform === 'linux') && Boolean(chromiumPath);

  let mode = 'browser';
  if (canUseNativeWebView2) mode = 'native-webview2';
  else if (canUseEdgeApp) mode = 'edge-app';
  else if (canUseMacWkWebView) mode = 'native-wkwebview';
  else if (canUseChromiumApp) mode = 'chromium-app';

  return {
    platform,
    supported: mode !== 'browser',
    mode,
    cscAvailable: Boolean(cscPath),
    cscPath,
    webView2Available: Boolean(webView2.available),
    webView2Version: webView2.version || '',
    webView2DllPath: webView2.dllPath || '',
    edgeAvailable: Boolean(edgePath),
    edgePath,
    swiftcAvailable: Boolean(swiftcPath),
    swiftcPath,
    chromiumAvailable: Boolean(chromiumPath),
    chromiumPath,
    binaryPath: paths.binaryPath,
    binaryExists,
    distBinaryPath: paths.distBinaryPath,
    distBinaryExists,
    appBundlePath: paths.appBundlePath,
    binaryUpToDate,
    iconPath: paths.iconPath,
    pngIconPath: paths.pngIconPath,
    icnsIconPath: paths.icnsIconPath,
    iconExists,
    statePath: paths.statePath,
    pidPath: paths.pidPath,
    webView2ProfileDir: paths.webView2ProfileDir,
    edgeProfileDir: paths.edgeProfileDir,
    chromiumProfileDir: paths.chromiumProfileDir,
  };
}

let cachedDesktopSession = null;

const DESKTOP_SESSION_PROBE_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AgDeskProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint id);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool GetUserObjectInformation(IntPtr h, int idx, StringBuilder sb, int len, out int need);
  public static string Name(IntPtr h) {
    if (h == IntPtr.Zero) return "";
    var sb = new StringBuilder(256);
    int need;
    return GetUserObjectInformation(h, 2, sb, sb.Capacity * 2, out need) ? sb.ToString() : "";
  }
}
'@
$ws = [AgDeskProbe]::Name([AgDeskProbe]::GetProcessWindowStation())
$dk = [AgDeskProbe]::Name([AgDeskProbe]::GetThreadDesktop([AgDeskProbe]::GetCurrentThreadId()))
Write-Output "$ws|$dk"
`.trim();
const DESKTOP_SESSION_PROBE_ENCODED = Buffer.from(DESKTOP_SESSION_PROBE_PS, 'utf16le').toString('base64');

/**
 * Parses "WindowStation|DesktopName" output from the Win32 desktop session probe.
 */
export function parseDesktopSessionProbeOutput(rawOutput) {
  const lines = String(rawOutput || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines.length > 0 ? lines[lines.length - 1] : '';
  const pipeIdx = last.indexOf('|');
  if (pipeIdx < 0) {
    return { parsed: false, interactiveDesktop: true, windowStation: '', desktopName: '' };
  }
  const windowStation = last.slice(0, pipeIdx).trim();
  const desktopName = last.slice(pipeIdx + 1).trim();
  if (!windowStation && !desktopName) {
    return { parsed: false, interactiveDesktop: true, windowStation: '', desktopName: '' };
  }
  const interactiveDesktop = /^winsta0$/i.test(windowStation) && /^default$/i.test(desktopName);
  return {
    parsed: true,
    interactiveDesktop,
    windowStation,
    desktopName,
  };
}

/**
 * Checks whether the current Windows process is attached to the user's visible interactive desktop
 * (WinSta0\Default) rather than a hidden/isolated desktop (e.g. Session 0 service or sandboxed exebox).
 */
export function detectVisibleDesktopSession(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') {
    return { interactiveDesktop: true, windowStation: '', desktopName: '' };
  }
  if (typeof options.interactiveDesktop === 'boolean') {
    return {
      interactiveDesktop: options.interactiveDesktop,
      windowStation: 'WinSta0',
      desktopName: options.interactiveDesktop ? 'Default' : 'hidden',
    };
  }
  if (!options.forceRefresh && cachedDesktopSession) {
    return cachedDesktopSession;
  }
  try {
    const execRunner = options.execFileSyncImpl || execFileSync;
    const out = String(
      execRunner(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', DESKTOP_SESSION_PROBE_ENCODED],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 4500,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      ) || ''
    );
    const result = parseDesktopSessionProbeOutput(out);
    if (!result.parsed) {
      return { interactiveDesktop: true, windowStation: '', desktopName: '' };
    }
    cachedDesktopSession = {
      interactiveDesktop: result.interactiveDesktop,
      windowStation: result.windowStation,
      desktopName: result.desktopName,
    };
    return cachedDesktopSession;
  } catch {
    return { interactiveDesktop: true, windowStation: '', desktopName: '' };
  }
}

/**
 * Convenience predicate returning true when attached to the interactive Windows desktop (WinSta0\Default).
 */
export function isInteractiveWindowsDesktop(options = {}) {
  return detectVisibleDesktopSession(options).interactiveDesktop;
}

/**
 * Returns the concise status payload for GET /api/studio/desktop-status and CLI --status.
 */
export function getDesktopStatus(options = {}) {
  const cap = detectDesktopCapabilities(options);
  const desk = detectVisibleDesktopSession(options);
  return {
    platform: cap.platform,
    supported: cap.supported,
    mode: cap.mode,
    binaryExists: cap.binaryExists,
    distBinaryExists: cap.distBinaryExists,
    binaryUpToDate: cap.binaryUpToDate,
    iconExists: cap.iconExists,
    webView2Available: cap.webView2Available,
    webView2Version: cap.webView2Version,
    cscAvailable: cap.cscAvailable,
    swiftcAvailable: cap.swiftcAvailable,
    chromiumAvailable: cap.chromiumAvailable,
    interactiveDesktop: desk.interactiveDesktop,
    windowStation: desk.windowStation,
    desktopName: desk.desktopName,
    edgeAvailable: cap.edgeAvailable,
    binaryPath: cap.binaryPath,
    distBinaryPath: cap.distBinaryPath,
    iconPath: cap.iconPath,
    statePath: cap.statePath,
  };
}

/**
 * Appends ?desktop=1 cleanly so Studio detects native desktop host mode.
 */
export function buildDesktopStudioUrl(baseUrl = 'http://127.0.0.1:19420') {
  const u = new URL(String(baseUrl || 'http://127.0.0.1:19420'));
  u.searchParams.set('desktop', '1');
  return u.toString();
}

/**
 * Builds command-line arguments for AntigravityEnhancedStudio.exe.
 */
export function buildNativeHostArgs(options = {}) {
  const url = buildDesktopStudioUrl(options.studioUrl || options.url || 'http://127.0.0.1:19420');
  const args = ['--url', url];
  if (options.webView2ProfileDir || options.userDataDir) {
    args.push('--user-data-dir', path.resolve(options.webView2ProfileDir || options.userDataDir));
  }
  if (options.statePath) {
    args.push('--state', path.resolve(options.statePath));
  }
  if (options.pidPath) {
    args.push('--pid-file', path.resolve(options.pidPath));
  }
  if (options.iconPath) {
    args.push('--icon', path.resolve(options.iconPath));
  }
  if (options.webView2DllPath) {
    args.push('--webview2-dll', path.resolve(options.webView2DllPath));
  }
  if (options.title) {
    args.push('--title', String(options.title));
  }
  if (options.mutex) {
    args.push('--mutex', String(options.mutex));
  }
  return args;
}

/**
 * Builds graceful fallback CLI arguments for Microsoft Edge --app mode.
 */
export function buildEdgeAppFallbackArgs(options = {}) {
  const url = buildDesktopStudioUrl(options.studioUrl || options.url || 'http://127.0.0.1:19420');
  const width = Math.max(900, Math.round(Number(options.width) || DEFAULT_WINDOW_STATE.width));
  const height = Math.max(620, Math.round(Number(options.height) || DEFAULT_WINDOW_STATE.height));
  const profileDir = path.resolve(
    options.edgeProfileDir || options.profileDir || path.join(resolveDataDir(options), 'edge-app-profile')
  );
  return [
    `--app=${url}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=${width},${height}`,
    '--class=AntigravityEnhancedStudio',
  ];
}

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

export function readRunningDesktopPid(pidPath) {
  if (!pidPath || !fs.existsSync(pidPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(pidPath, 'utf8'));
    const pid = Number(raw?.pid);
    if (Number.isInteger(pid) && pid > 0 && isPidAlive(pid)) {
      return { pid, hwnd: raw.hwnd || null, startedAt: raw.startedAt || null };
    }
  } catch {
    // Ignore stale or invalid pid file
  }
  return null;
}

function filesHaveSameContent(pathA, pathB) {
  try {
    const statA = fs.statSync(pathA);
    const statB = fs.statSync(pathB);
    if (statA.size !== statB.size) return false;
    const hashA = crypto.createHash('sha256').update(fs.readFileSync(pathA)).digest('hex');
    const hashB = crypto.createHash('sha256').update(fs.readFileSync(pathB)).digest('hex');
    return hashA === hashB;
  } catch {
    return false;
  }
}

function syncDistBinary(sourceBinaryPath, options = {}) {
  const shouldPublishDist =
    options.publishDist === true || (options.publishDist !== false && isDefaultRepoDataDir(options.dataDir));
  if (!shouldPublishDist) {
    return { distBinaryPath: null, distLockedInUse: false };
  }
  const distDir = path.join(REPO_ROOT, 'dist');
  const targetDist = path.join(distDir, DIST_BINARY_NAME);
  try {
    fs.mkdirSync(distDir, { recursive: true });
    if (fs.existsSync(targetDist) && filesHaveSameContent(sourceBinaryPath, targetDist)) {
      return { distBinaryPath: targetDist, distLockedInUse: false };
    }
    fs.copyFileSync(sourceBinaryPath, targetDist);
    return { distBinaryPath: targetDist, distLockedInUse: false };
  } catch {
    // Non-fatal if dist/Antigravity Enhanced.exe is currently open & locked
    const exists = fs.existsSync(targetDist);
    return {
      distBinaryPath: exists ? targetDist : null,
      distLockedInUse: exists,
    };
  }
}

/**
 * Builds the standalone Desktop Studio host:
 * - Windows (win32): compiles C# WebView2 executable into .atelier-data/bin & dist/Antigravity Enhanced.exe
 * - macOS (darwin): generates .icns + Antigravity Enhanced.app bundle (native Swift WKWebView if swiftc is present)
 * - Linux (linux): generates 256px PNG icon + standalone antigravity-enhanced executable launcher
 */
export function buildNativeStudioBinary(options = {}) {
  const platform = options.platform ?? process.platform;
  const cap = detectDesktopCapabilities({ ...options, platform });
  const paths = getDesktopPaths({ ...options, platform });
  fs.mkdirSync(paths.binDir, { recursive: true });

  if (platform === 'darwin' || platform === 'linux') {
    const shouldPublishDist =
      options.publishDist === true || (options.publishDist !== false && isDefaultRepoDataDir(options.dataDir));
    return buildUnixDesktopApp({
      ...options,
      platform,
      repoRoot: options.repoRoot || REPO_ROOT,
      paths,
      publishDist: shouldPublishDist,
    });
  }

  // Always ensure the multi-size .ico exists first on Windows
  const iconInfo = ensureStudioIcon(paths.iconPath, { force: Boolean(options.forceIcon) });

  if (cap.platform !== 'win32') {
    throw new Error(`Desktop app packaging is supported on Windows, macOS, and Linux (unsupported platform: ${cap.platform}).`);
  }
  if (!cap.cscAvailable) {
    throw new Error('Windows .NET csc.exe compiler was not found.');
  }

  if (!options.force && isBinaryHashUpToDate(paths)) {
    const stat = fs.statSync(paths.binaryPath);
    const header = Buffer.alloc(2);
    const fd = fs.openSync(paths.binaryPath, 'r');
    try {
      fs.readSync(fd, header, 0, 2, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (header[0] === 0x4d && header[1] === 0x5a) {
      const distSync = syncDistBinary(paths.binaryPath, options);
      return {
        built: false,
        cached: true,
        binaryPath: paths.binaryPath,
        distBinaryPath: distSync.distBinaryPath,
        ...(distSync.distLockedInUse ? { distLockedInUse: true } : {}),
        iconPath: iconInfo.iconPath,
        hash: NATIVE_HOST_SOURCE_HASH,
        sizeBytes: stat.size,
      };
    }
  }

  const csPath = path.join(paths.binDir, `AntigravityEnhancedStudio.${process.pid}.cs`);
  const tmpExePath = path.join(paths.binDir, `AntigravityEnhancedStudio.${process.pid}.tmp.exe`);
  const is64BitCsc = cap.cscPath.toLowerCase().includes('framework64');
  const cscArgs = [
    '/nologo',
    '/optimize+',
    '/target:winexe',
    `/platform:${is64BitCsc ? 'x64' : 'x86'}`,
    `/win32icon:${iconInfo.iconPath}`,
    `/out:${tmpExePath}`,
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    csPath,
  ];

  fs.writeFileSync(csPath, NATIVE_HOST_CS_SOURCE, 'utf8');
  try {
    const execRunner = options.execFileSyncImpl || execFileSync;
    execRunner(cap.cscPath, cscArgs, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeoutMs ?? 25000,
    });
  } catch (err) {
    const details = String(err.stdout || err.stderr || err.message || '').trim();
    throw new Error(`Failed to compile ${STUDIO_BINARY_NAME}: ${details}`);
  } finally {
    try {
      fs.rmSync(csPath, { force: true });
    } catch {
      // Non-fatal
    }
  }

  if (!fs.existsSync(tmpExePath)) {
    throw new Error(`Compiler finished without producing ${STUDIO_BINARY_NAME}`);
  }

  try {
    try {
      fs.renameSync(tmpExePath, paths.binaryPath);
    } catch (renameErr) {
      try {
        fs.copyFileSync(tmpExePath, paths.binaryPath);
        fs.rmSync(tmpExePath, { force: true });
      } catch {
        fs.rmSync(tmpExePath, { force: true });
        if (fs.existsSync(paths.binaryPath)) {
          // Existing binary is currently running & locked — reuse it gracefully
          const existingStat = fs.statSync(paths.binaryPath);
          const distSync = syncDistBinary(paths.binaryPath, options);
          return {
            built: false,
            cached: true,
            lockedInUse: true,
            binaryPath: paths.binaryPath,
            distBinaryPath: distSync.distBinaryPath,
            ...(distSync.distLockedInUse ? { distLockedInUse: true } : {}),
            iconPath: iconInfo.iconPath,
            hash: NATIVE_HOST_SOURCE_HASH,
            sizeBytes: existingStat.size,
          };
        }
        throw renameErr;
      }
    }
  } finally {
    if (fs.existsSync(tmpExePath)) {
      try {
        fs.rmSync(tmpExePath, { force: true });
      } catch {
        // Ignore
      }
    }
  }

  const stat = fs.statSync(paths.binaryPath);
  const magic = Buffer.alloc(2);
  const fd = fs.openSync(paths.binaryPath, 'r');
  try {
    fs.readSync(fd, magic, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
    throw new Error(`Compiled binary ${paths.binaryPath} does not have a valid PE MZ header`);
  }

  fs.writeFileSync(paths.sourceHashPath, `${NATIVE_HOST_SOURCE_HASH}\n`, 'utf8');

  const distSync = syncDistBinary(paths.binaryPath, options);

  return {
    built: true,
    cached: false,
    binaryPath: paths.binaryPath,
    distBinaryPath: distSync.distBinaryPath,
    ...(distSync.distLockedInUse ? { distLockedInUse: true } : {}),
    iconPath: iconInfo.iconPath,
    hash: NATIVE_HOST_SOURCE_HASH,
    sizeBytes: stat.size,
  };
}

function openBrowserFallback(url, spawnImpl = spawn, platform = process.platform) {
  let child = null;
  if (platform === 'win32') {
    child = spawnImpl('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
  } else if (platform === 'darwin') {
    child = spawnImpl('open', [url], { detached: true, stdio: 'ignore' });
  } else {
    child = spawnImpl('xdg-open', [url], { detached: true, stdio: 'ignore' });
  }
  child?.unref?.();
  return child?.pid ?? null;
}

/**
 * Launches (or focuses the already-running single instance of) the Native Windows Desktop Studio App.
 * Prefers dist/Antigravity Enhanced.exe on the default workspace and falls back to Edge --app or browser
 * only when native WebView2 host is genuinely unavailable.
 */
export async function launchNativeDesktopStudio(options = {}) {
  const studioUrl = buildDesktopStudioUrl(options.studioUrl || 'http://127.0.0.1:19420');
  const cap = detectDesktopCapabilities(options);
  const spawnImpl = options.spawnImpl || spawn;

  // Never spawn an invisible GUI window onto a hidden/isolated desktop (e.g. non-interactive sandbox or service).
  if (cap.platform === 'win32' && !options.allowHiddenDesktop) {
    const desk =
      typeof options.interactiveDesktop === 'boolean'
        ? detectVisibleDesktopSession({ platform: 'win32', interactiveDesktop: options.interactiveDesktop })
        : options.spawnImpl
          ? { interactiveDesktop: true, windowStation: 'WinSta0', desktopName: 'Default' }
          : detectVisibleDesktopSession({ platform: 'win32' });
    if (!desk.interactiveDesktop) {
      const sessionLabel = desk.windowStation && desk.desktopName
        ? `${desk.windowStation}\\${desk.desktopName}`
        : desk.desktopName || 'non-interactive';
      return {
        ok: false,
        code: 'NON_INTERACTIVE_DESKTOP',
        mode: cap.mode,
        pid: null,
        focused: false,
        binaryPath: cap.distBinaryExists ? cap.distBinaryPath : cap.binaryExists ? cap.binaryPath : null,
        distBinaryPath: cap.distBinaryExists ? cap.distBinaryPath : null,
        iconPath: cap.iconExists ? cap.iconPath : null,
        url: studioUrl,
        interactiveDesktop: false,
        windowStation: desk.windowStation || '',
        desktopName: desk.desktopName || '',
        fallbackHint:
          `Daemon is running in non-interactive desktop session "${sessionLabel}" (not WinSta0\\Default). ` +
          'Double-click dist\\Antigravity Enhanced.exe, run start-atelier-silent.vbs, or run "npm run app" from your Windows desktop.',
      };
    }
  }

  if (cap.mode === 'native-webview2') {
    let binaryPath = cap.binaryPath;
    let distBinaryPath = cap.distBinaryExists ? cap.distBinaryPath : null;
    let iconPath = cap.iconPath;
    try {
      if (cap.cscAvailable) {
        const buildInfo = buildNativeStudioBinary(options);
        binaryPath = buildInfo.binaryPath;
        distBinaryPath = buildInfo.distBinaryPath || distBinaryPath;
        iconPath = buildInfo.iconPath;
      }
    } catch (err) {
      if (!fs.existsSync(binaryPath) && !(distBinaryPath && fs.existsSync(distBinaryPath))) {
        if (cap.edgeAvailable) {
          return launchEdgeFallback(cap, studioUrl, spawnImpl, options, err.message);
        }
        const pid = openBrowserFallback(studioUrl, spawnImpl, cap.platform);
        return {
          ok: true,
          mode: 'browser',
          pid,
          focused: false,
          binaryPath: null,
          iconPath: fs.existsSync(iconPath) ? iconPath : null,
          url: studioUrl,
          fallbackReason: err.message,
        };
      }
    }

    const launchBinaryPath =
      distBinaryPath && fs.existsSync(distBinaryPath) ? distBinaryPath : binaryPath;
    const running = readRunningDesktopPid(cap.pidPath);
    const args = buildNativeHostArgs({
      studioUrl,
      webView2ProfileDir: cap.webView2ProfileDir,
      statePath: cap.statePath,
      pidPath: cap.pidPath,
      iconPath,
      webView2DllPath: cap.webView2DllPath,
      title: options.title || STUDIO_WINDOW_TITLE,
    });
    const child = spawnImpl(launchBinaryPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child?.unref?.();

    return {
      ok: true,
      mode: 'native-webview2',
      pid: running ? running.pid : child?.pid ?? null,
      focused: Boolean(running),
      binaryPath: launchBinaryPath,
      distBinaryPath,
      iconPath,
      url: studioUrl,
    };
  }

  if (cap.mode === 'native-wkwebview') {
    let binaryPath = cap.binaryPath;
    let distBinaryPath = cap.distBinaryExists ? cap.distBinaryPath : null;
    let iconPath = cap.iconPath;
    try {
      if (cap.swiftcAvailable) {
        const buildInfo = buildNativeStudioBinary({ ...options, platform: 'darwin' });
        binaryPath = buildInfo.binaryPath;
        distBinaryPath = buildInfo.distBinaryPath || distBinaryPath;
        iconPath = buildInfo.iconPath;
      }
    } catch (err) {
      if (!fs.existsSync(binaryPath)) {
        if (cap.chromiumAvailable) {
          return launchChromiumAppFallback(cap, studioUrl, spawnImpl, options, err.message);
        }
        const pid = openBrowserFallback(studioUrl, spawnImpl, cap.platform);
        return {
          ok: true,
          mode: 'browser',
          pid,
          focused: false,
          binaryPath: null,
          iconPath: fs.existsSync(iconPath) ? iconPath : null,
          url: studioUrl,
          fallbackReason: err.message,
        };
      }
    }

    const running = readRunningDesktopPid(cap.pidPath);
    const args = buildNativeHostArgs({
      studioUrl,
      statePath: cap.statePath,
      pidPath: cap.pidPath,
      title: options.title || STUDIO_WINDOW_TITLE,
    });
    const child = spawnImpl(binaryPath, args, {
      detached: true,
      stdio: 'ignore',
    });
    child?.unref?.();

    return {
      ok: true,
      mode: 'native-wkwebview',
      pid: running ? running.pid : child?.pid ?? null,
      focused: Boolean(running),
      binaryPath,
      distBinaryPath,
      iconPath,
      url: studioUrl,
    };
  }

  if (cap.mode === 'chromium-app') {
    return launchChromiumAppFallback(cap, studioUrl, spawnImpl, options, '');
  }

  if (cap.mode === 'edge-app') {
    return launchEdgeFallback(cap, studioUrl, spawnImpl, options, 'WebView2/csc unavailable');
  }

  const pid = openBrowserFallback(studioUrl, spawnImpl, cap.platform);
  return {
    ok: true,
    mode: 'browser',
    pid,
    focused: false,
    binaryPath: null,
    iconPath: cap.iconExists ? cap.iconPath : null,
    url: studioUrl,
  };
}

function launchChromiumAppFallback(cap, studioUrl, spawnImpl, options, reason) {
  const args = buildEdgeAppFallbackArgs({
    studioUrl,
    edgeProfileDir: cap.chromiumProfileDir,
    ...options,
  });
  const child = spawnImpl(cap.chromiumPath, args, {
    detached: true,
    stdio: 'ignore',
  });
  child?.unref?.();
  return {
    ok: true,
    mode: 'chromium-app',
    pid: child?.pid ?? null,
    focused: false,
    binaryPath: cap.chromiumPath,
    iconPath: cap.iconExists ? cap.iconPath : null,
    url: studioUrl,
    ...(reason ? { fallbackReason: reason } : {}),
  };
}

function launchEdgeFallback(cap, studioUrl, spawnImpl, options, reason) {
  const args = buildEdgeAppFallbackArgs({
    studioUrl,
    edgeProfileDir: cap.edgeProfileDir,
    ...options,
  });
  const child = spawnImpl(cap.edgePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child?.unref?.();
  return {
    ok: true,
    mode: 'edge-app',
    pid: child?.pid ?? null,
    focused: false,
    binaryPath: cap.edgePath,
    iconPath: cap.iconExists ? cap.iconPath : null,
    url: studioUrl,
    fallbackReason: reason || '',
  };
}

/**
 * Creates/updates application menu & desktop shortcuts on Windows (.lnk),
 * macOS (~/Applications/Antigravity Enhanced.app), and Linux (.desktop + hicolor PNG icon).
 */
export async function createDesktopShortcuts(options = {}) {
  const platform = options.platform ?? process.platform;
  const repoRoot = path.resolve(options.repoRoot || REPO_ROOT);
  const paths = getDesktopPaths({ ...options, platform });

  if (platform === 'darwin' || platform === 'linux') {
    const shouldPublishDist =
      options.publishDist === true || (options.publishDist !== false && isDefaultRepoDataDir(options.dataDir));
    return createUnixDesktopShortcuts({
      ...options,
      platform,
      repoRoot,
      paths,
      publishDist: shouldPublishDist,
    });
  }

  if (platform !== 'win32') {
    return { ok: false, supported: false, shortcuts: [], reason: `Unsupported platform: ${platform}` };
  }

  const iconInfo = ensureStudioIcon(paths.iconPath);
  const vbsPath = path.join(repoRoot, 'launch-studio-app.vbs');
  const sysRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const wscriptPath = path.join(sysRoot, 'System32', 'wscript.exe');

  const targets = [];
  if (Array.isArray(options.shortcutPaths) && options.shortcutPaths.length > 0) {
    for (const p of options.shortcutPaths) targets.push(path.resolve(p));
  } else {
    const startMenuDir = path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs'
    );
    targets.push(path.join(startMenuDir, `${STUDIO_APP_NAME}.lnk`));
    if (options.includeDesktop !== false) {
      const desktopDir = path.join(os.homedir(), 'Desktop');
      const oneDriveDesktop = path.join(os.homedir(), 'OneDrive', 'Desktop');
      const resolvedDesktop = fs.existsSync(oneDriveDesktop) ? oneDriveDesktop : desktopDir;
      if (fs.existsSync(resolvedDesktop)) {
        targets.push(path.join(resolvedDesktop, `${STUDIO_APP_NAME}.lnk`));
      }
    }
  }

  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$inputObj = $env:ATELIER_SHORTCUT_INPUT | ConvertFrom-Json
$shell = New-Object -ComObject WScript.Shell
$created = New-Object System.Collections.ArrayList
foreach ($lnkPath in @($inputObj.targets)) {
  $dir = Split-Path -Parent $lnkPath
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  $sc = $shell.CreateShortcut($lnkPath)
  $sc.TargetPath = [string]$inputObj.targetPath
  $sc.Arguments = [string]$inputObj.arguments
  $sc.WorkingDirectory = [string]$inputObj.workingDirectory
  $sc.IconLocation = [string]$inputObj.iconLocation
  $sc.Description = [string]$inputObj.description
  $sc.Save()
  [void]$created.Add($lnkPath)
}
[PSCustomObject]@{ ok = $true; shortcuts = @($created) } | ConvertTo-Json -Depth 4 -Compress
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const distExe = path.join(repoRoot, 'dist', DIST_BINARY_NAME);
  const directExe = fs.existsSync(distExe) ? distExe : fs.existsSync(paths.binaryPath) ? paths.binaryPath : '';
  const payload = {
    targets,
    targetPath: directExe || wscriptPath,
    arguments: directExe ? '' : `//B //NoLogo "${vbsPath}"`,
    workingDirectory: repoRoot,
    iconLocation: directExe ? `${directExe},0` : `${iconInfo.iconPath},0`,
    description: 'Antigravity Enhanced',
  };

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      windowsHide: true,
      timeout: 12000,
      env: { ...process.env, ATELIER_SHORTCUT_INPUT: JSON.stringify(payload) },
    }
  );
  const parsed = JSON.parse(String(stdout || '{}').trim() || '{}');
  return {
    ok: Boolean(parsed.ok),
    supported: true,
    iconPath: iconInfo.iconPath,
    shortcuts: Array.isArray(parsed.shortcuts) ? parsed.shortcuts : [],
  };
}
