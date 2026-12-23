' Face ID dasturini oynasiz ishga tushiradi. Windows'ga kirilganda "Zavodlar Face ID" vazifasi shu faylni ochadi.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node --env-file=.env agent.mjs >> agent.log 2>&1", 0, True
