' Antigravity Enhanced - Silent Native Desktop Studio Launcher
' Launches the native Windows Config Studio app with zero flashing console window.
Option Explicit
Dim shell, fso, repoDir, desktopScript, nodeExe, pfNode, cmd, arg, extraArgs
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

repoDir = fso.GetParentFolderName(WScript.ScriptFullName)
desktopScript = fso.BuildPath(repoDir, "cli\desktop-app.mjs")

nodeExe = "node.exe"
pfNode = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
If fso.FileExists(pfNode) Then
  nodeExe = pfNode
ElseIf fso.FileExists("C:\Program Files\nodejs\node.exe") Then
  nodeExe = "C:\Program Files\nodejs\node.exe"
End If

extraArgs = ""
For Each arg In WScript.Arguments
  extraArgs = extraArgs & " " & Chr(34) & Replace(arg, Chr(34), Chr(34) & Chr(34)) & Chr(34)
Next

shell.CurrentDirectory = repoDir
cmd = Chr(34) & nodeExe & Chr(34) & " " & Chr(34) & desktopScript & Chr(34) & extraArgs
' Window style 0 = completely hidden, False = do not block caller
shell.Run cmd, 0, False
