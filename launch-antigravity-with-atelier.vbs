' Antigravity Atelier - Silent Dual Launcher (Atelier Daemon + Antigravity)
' Starts or wakes Atelier silently in the interactive desktop session, then immediately launches Antigravity with CDP enabled.
Option Explicit
Dim shell, fso, repoDir, silentVbs, wscriptExe, targetExe, arg, i, passArgs, hasCdp, appCmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

repoDir = fso.GetParentFolderName(WScript.ScriptFullName)
silentVbs = fso.BuildPath(repoDir, "start-atelier-silent.vbs")
wscriptExe = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\wscript.exe")
If Not fso.FileExists(wscriptExe) Then wscriptExe = "wscript.exe"

If fso.FileExists(silentVbs) Then
  shell.Run Chr(34) & wscriptExe & Chr(34) & " //B //NoLogo " & Chr(34) & silentVbs & Chr(34), 0, False
End If

targetExe = ""
passArgs = ""
hasCdp = False
i = 0
Do While i < WScript.Arguments.Count
  arg = WScript.Arguments(i)
  If LCase(arg) = "--exe" And (i + 1) < WScript.Arguments.Count Then
    targetExe = WScript.Arguments(i + 1)
    i = i + 2
  Else
    If InStr(1, LCase(arg), "--remote-debugging-port", vbTextCompare) > 0 Then hasCdp = True
    If arg = "" Or InStr(1, arg, " ") > 0 Or InStr(1, arg, Chr(34)) > 0 Then
      passArgs = passArgs & " " & Chr(34) & Replace(arg, Chr(34), "\" & Chr(34)) & Chr(34)
    Else
      passArgs = passArgs & " " & arg
    End If
    i = i + 1
  End If
Loop

If Not hasCdp Then
  passArgs = passArgs & " --remote-debugging-port=0"
End If

If targetExe = "" Or Not fso.FileExists(targetExe) Then
  targetExe = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe")
End If

If fso.FileExists(targetExe) Then
  appCmd = Chr(34) & targetExe & Chr(34) & passArgs
  shell.Run appCmd, 1, False
End If
