const vscode = require('vscode');

let activationCount = 0;

function activate(context) {
  activationCount += 1;
  const output = vscode.window.createOutputChannel('Veasel Smoke');
  output.appendLine('activated:' + activationCount);

  const diags = vscode.languages.createDiagnosticCollection('veasel-smoke');
  context.subscriptions.push(output, diags);

  const evaluateDoc = (doc) => {
    if (!doc) return;
    const text = doc.getText();
    const lines = text.split('\n');
    const found = [];
    for (let i = 0; i < lines.length; i++) {
      const idx = lines[i].indexOf('SMOKE_WARN');
      if (idx >= 0) {
        const range = new vscode.Range(i, idx, i, idx + 'SMOKE_WARN'.length);
        const diag = new vscode.Diagnostic(range, 'Smoke warning marker detected', vscode.DiagnosticSeverity.Warning);
        diag.code = 'SMOKE001';
        found.push(diag);
      }
    }
    diags.set(doc.uri, found);
  };

  for (const doc of vscode.workspace.textDocuments) {
    evaluateDoc(doc);
  }
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(evaluateDoc),
    vscode.workspace.onDidChangeTextDocument((ev) => evaluateDoc(ev.document)),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('veasel.smoke.ping', (...args) => {
      return {
        pong: true,
        activationCount,
        args,
        workspaceCount: (vscode.workspace.workspaceFolders || []).length,
        openDocs: vscode.workspace.textDocuments.map((d) => ({
          uri: d.uri.toString(),
          languageId: d.languageId,
          version: d.version,
        })),
      };
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('veasel.smoke.checkEnv', () => {
      return {
        hasVeaselToken: Object.prototype.hasOwnProperty.call(process.env, 'VEASEL_API_TOKEN'),
        hasAnthropic: Object.prototype.hasOwnProperty.call(process.env, 'ANTHROPIC_API_KEY'),
        hasOpenAI: Object.prototype.hasOwnProperty.call(process.env, 'OPENAI_API_KEY'),
        hasGemini: Object.prototype.hasOwnProperty.call(process.env, 'GEMINI_API_KEY'),
        hasMeta: Object.prototype.hasOwnProperty.call(process.env, 'META_API_KEY'),
        hasOpenRouter: Object.prototype.hasOwnProperty.call(process.env, 'OPENROUTER_API_KEY'),
        safeVar: process.env.VEASEL_EXTHOST_SAFE_VAR || '',
      };
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('veasel.smoke.pushDiag', (filePath, line, startChar, endChar, message) => {
      const uri = vscode.Uri.file(filePath);
      const range = new vscode.Range(line || 0, startChar || 0, line || 0, endChar || 1);
      const diag = new vscode.Diagnostic(range, message || 'Custom smoke diagnostic', vscode.DiagnosticSeverity.Error);
      diag.code = 'SMOKE_CMD';
      diags.set(uri, [diag]);
      vscode.window.showInformationMessage('Diagnostic pushed for ' + filePath);
      return { pushed: true, uri: uri.toString() };
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('veasel.smoke.slowCancellable', (delayMs, token) => {
      return new Promise((resolve) => {
        if (token && token.isCancellationRequested) {
          resolve({ cancelled: true });
          return;
        }
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          resolve({ cancelled: false });
        }, Number(delayMs) || 5000);
        if (token && typeof token.onCancellationRequested === 'function') {
          token.onCancellationRequested(() => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve({ cancelled: true });
          });
        }
      });
    }),
  );

  return { activationCount };
}

function deactivate() {}

module.exports = { activate, deactivate };
