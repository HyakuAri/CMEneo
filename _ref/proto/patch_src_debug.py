p = r'D:\git工作目录\CitiesMapEditor\_ref\ofmp-main\ofoa-OFMP-569f201\electron\main.cjs'
s = open(p, encoding='utf-8').read()
if 'OFMP_DEBUG_LOG' in s:
    print('already')
    raise SystemExit

header = """const OFMP_DEBUG_LOG = (m) => { try { require('fs').appendFileSync('D:/git工作目录/CitiesMapEditor/_ref/src-log.txt', new Date().toISOString() + ' ' + m + '\\n'); } catch (e) {} };
process.on('uncaughtException', e => OFMP_DEBUG_LOG('UNCAUGHT ' + ((e && e.stack) || e)));
process.on('unhandledRejection', e => OFMP_DEBUG_LOG('REJECT ' + ((e && e.stack) || e)));
OFMP_DEBUG_LOG('module start');
"""
s = s.replace("const { app, BrowserWindow", header + "const { app, BrowserWindow", 1)
s = s.replace("if(!app.requestSingleInstanceLock()){app.quit();return;}",
              "OFMP_DEBUG_LOG('before lock');const __lock = app.requestSingleInstanceLock();OFMP_DEBUG_LOG('lock=' + __lock);if(!__lock){app.quit();return;}")
s = s.replace("app.whenReady().then(() => {", "OFMP_DEBUG_LOG('registering ready');app.whenReady().then(() => {OFMP_DEBUG_LOG('READY');")
s = s.replace("  return createEditorWindow();\n});", "  return createEditorWindow().then(()=>OFMP_DEBUG_LOG('editor created')).catch(e=>OFMP_DEBUG_LOG('editor error ' + e.stack));\n});")
s = s.replace("async function createEditorWindow() {", "async function createEditorWindow() {OFMP_DEBUG_LOG('createEditorWindow');")
s = s.replace("  await configureEditorWindow(editor, welcome);", "  OFMP_DEBUG_LOG('window built');await configureEditorWindow(editor, welcome);OFMP_DEBUG_LOG('configured');")
s = s.replace("app.on('window-all-closed', () => {", "app.on('window-all-closed', () => {OFMP_DEBUG_LOG('window-all-closed');")
open(p, 'w', encoding='utf-8').write(s)
print('patched src main.cjs')
