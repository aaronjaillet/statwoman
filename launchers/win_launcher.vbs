' StatWoman for Windows: starts StatWoman in the background (no black window) and opens it in its own window.
' Your game, Captivate files, logos and headshots are kept in Documents\StatWoman.
Option Explicit
Dim sh, fso, here, appDir, docs, data, port, url, i, lnk, places, p, userRoot, userApp, resFile, t
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
appDir = here & "\app"
docs = sh.SpecialFolders("MyDocuments")
data = docs & "\StatWoman"
port = 8787
url = "http://localhost:" & port & "/"

If sh.Run("cmd /c where node >nul 2>nul", 0, True) <> 0 Then
  If MsgBox("StatWoman needs Node.js (free) to run." & vbCrLf & vbCrLf & "Download the LTS version from nodejs.org, install it, then open StatWoman again." & vbCrLf & vbCrLf & "Open nodejs.org now?", vbYesNo + vbExclamation, "StatWoman") = vbYes Then sh.Run "https://nodejs.org/en/download"
  WScript.Quit
End If

' First run: put StatWoman on the Desktop and in the Start menu
places = Array(sh.SpecialFolders("Desktop"), sh.SpecialFolders("Programs"))
For Each p In places
  If Not fso.FileExists(p & "\StatWoman.lnk") Then
    Set lnk = sh.CreateShortcut(p & "\StatWoman.lnk")
    lnk.TargetPath = sh.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"
    lnk.Arguments = """" & WScript.ScriptFullName & """"
    lnk.WorkingDirectory = here
    lnk.IconLocation = here & "\app\StatWoman.ico"
    lnk.Description = "StatWoman football stats"
    lnk.Save
  End If
Next

Function Running()
  Dim h
  On Error Resume Next
  Set h = CreateObject("MSXML2.ServerXMLHTTP")
  h.setTimeouts 1000, 1000, 1000, 1000
  h.open "GET", url & "api/state?t=" & Timer, False
  h.send
  Running = (Err.Number = 0 And h.status = 200)
  On Error GoTo 0
End Function

If Not Running() Then
  If Not fso.FolderExists(data) Then fso.CreateFolder data
  ' check GitHub for a newer StatWoman (a few seconds at most; skipped when offline)
  userRoot = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\StatWoman"
  If Not fso.FolderExists(userRoot) Then fso.CreateFolder userRoot
  userApp = userRoot & "\app"
  resFile = userRoot & "\current.txt"
  If fso.FileExists(resFile) Then fso.DeleteFile resFile
  sh.Run "cmd /c node """ & appDir & "\update.js"" """ & appDir & """ """ & userApp & """ """ & resFile & """ 2>> """ & data & "\statwoman.log""", 0, True
  If fso.FileExists(resFile) Then
    t = Trim(fso.OpenTextFile(resFile).ReadAll)
    If fso.FileExists(t & "\server.js") Then appDir = t
  End If
  sh.CurrentDirectory = appDir
  sh.Environment("Process")("STATWOMAN_DATA") = data
  sh.Environment("Process")("PORT") = CStr(port)
  sh.Run "cmd /c node server.js >> """ & data & "\statwoman.log"" 2>&1", 0, False
  For i = 1 To 60
    WScript.Sleep 250
    If Running() Then Exit For
  Next
  If Not Running() Then
    MsgBox "StatWoman could not start. The details are in Documents\StatWoman\statwoman.log.", vbCritical, "StatWoman"
    WScript.Quit
  End If
End If

' Its own window (Microsoft Edge app mode), or the default browser
If sh.Run("cmd /c start """" msedge --app=" & url & " --window-size=1440,900", 0, False) <> 0 Then sh.Run url
