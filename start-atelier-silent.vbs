' Antigravity Atelier - Silent Interactive Desktop Launcher
' Launches the background daemon & Config Studio with zero flashing console window.
Option Explicit
Dim shell, fso, repoDir, studioScript, nodeExe, cmd, arg, extraArgs
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

repoDir = fso.GetParentFolderName(WScript.ScriptFullName)
studioScript = fso.BuildPath(repoDir, "cli\studio.mjs")

nodeExe = "node.exe"
If fso.FileExists("C:\Program Files\nodejs\node.exe") Then
  nodeExe = "C:\Program Files\nodejs\node.exe"
End If

extraArgs = ""
For Each arg In WScript.Arguments
  extraArgs = extraArgs & " " & Chr(34) & Replace(arg, Chr(34), Chr(34) & Chr(34)) & Chr(34)
Next

shell.CurrentDirectory = repoDir
cmd = Chr(34) & nodeExe & Chr(34) & " " & Chr(34) & studioScript & Chr(34) & extraArgs
' Window style 0 = completely hidden, False = do not block caller
shell.Run cmd, 0, False
