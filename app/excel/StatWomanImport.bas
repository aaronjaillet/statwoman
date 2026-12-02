Attribute VB_Name = "StatWomanImport"
' StatWoman -> CoachStats "Play Entry" importer
' Import this module into your game workbook (Alt+F11 > File > Import File...),
' then run ImportStatWomanPlays (Alt+F8). Pick output\coachstats_import.csv.
' Only the hand-entered columns are written. Formula columns are never touched.
Option Explicit

Private Const FIRST_ROW As Long = 8
Private Const LAST_ROW As Long = 403
Private Const INPUT_COLS As String = "E,M,N,O,P,Q,W,X,Z,AA,AB,AC,AD,AE,AH,AI,AL,AM,AN,AO,AP,AQ,AR,AS,AW,AX"

Public Sub ImportStatWomanPlays()
    Dim f As Variant, ws As Worksheet, cols() As String, header() As String
    Dim lineText As String, fields As Collection, r As Long, i As Long, n As Integer
    Dim calcMode As XlCalculation

    f = Application.GetOpenFilename("StatWoman CoachStats export (*.csv),*.csv", , "Choose coachstats_import.csv")
    If f = False Then Exit Sub
    Set ws = ThisWorkbook.Worksheets("Play Entry")

    If MsgBox("This replaces every entry on the Play Entry sheet (rows " & FIRST_ROW & "-" & LAST_ROW & _
              ") with the plays from StatWoman." & vbCrLf & vbCrLf & "Save a copy of this game file first if it has plays you want to keep." & _
              vbCrLf & vbCrLf & "Continue?", vbExclamation + vbYesNo, "StatWoman import") <> vbYes Then Exit Sub

    calcMode = Application.Calculation
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.Calculation = xlCalculationManual
    On Error GoTo Done

    cols = Split(INPUT_COLS, ",")
    For i = LBound(cols) To UBound(cols)
        ws.Range(cols(i) & FIRST_ROW & ":" & cols(i) & LAST_ROW).ClearContents
    Next i

    n = FreeFile
    Open f For Input As #n
    Line Input #n, lineText
    header = SplitCsv(lineText)
    r = FIRST_ROW
    Do While Not EOF(n)
        Line Input #n, lineText
        If Len(Trim$(lineText)) > 0 Then
            If r > LAST_ROW Then
                MsgBox "Stopped at row " & LAST_ROW & " - the Play Entry sheet is full.", vbInformation
                Exit Do
            End If
            Dim v() As String
            v = SplitCsv(lineText)
            For i = LBound(header) To UBound(header)
                If i <= UBound(v) Then
                    If Len(v(i)) > 0 Then
                        If IsNumeric(v(i)) And header(i) <> "O" Then
                            ws.Range(header(i) & r).Value = CDbl(v(i))
                        Else
                            ws.Range(header(i) & r).Value = v(i)
                        End If
                    End If
                End If
            Next i
            r = r + 1
        End If
    Loop

Done:
    Dim errMsg As String
    errMsg = Err.Description
    If Err.Number = 0 Then errMsg = ""
    On Error Resume Next
    Close #n
    On Error GoTo 0
    Application.Calculation = calcMode
    Application.EnableEvents = True
    Application.ScreenUpdating = True
    If Len(errMsg) > 0 Then
        MsgBox "Import stopped: " & errMsg, vbCritical
    Else
        Application.CalculateFull
        MsgBox (r - FIRST_ROW) & " rows imported. Check the Error Check tab, then run your usual reports.", vbInformation, "StatWoman import"
    End If
End Sub

' Minimal CSV splitter that understands quoted fields.
Private Function SplitCsv(ByVal s As String) As String()
    Dim out() As String, cur As String, inQ As Boolean, i As Long, c As String, k As Long
    ReDim out(0 To 0)
    For i = 1 To Len(s)
        c = Mid$(s, i, 1)
        If inQ Then
            If c = """" Then
                If Mid$(s, i + 1, 1) = """" Then
                    cur = cur & """": i = i + 1
                Else
                    inQ = False
                End If
            Else
                cur = cur & c
            End If
        ElseIf c = """" Then
            inQ = True
        ElseIf c = "," Then
            out(k) = cur: cur = "": k = k + 1: ReDim Preserve out(0 To k)
        Else
            cur = cur & c
        End If
    Next i
    out(k) = cur
    SplitCsv = out
End Function
