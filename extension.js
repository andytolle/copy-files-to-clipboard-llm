const vscode = require('vscode');
const path = require('path');

const SELECTION_HISTORY_KEY = 'copyFilesToClipboard.selectionHistory';

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
    // Command to copy the current selection
    let copyDisposable = vscode.commands.registerCommand('extension.copyFilesToClipboard', async (fileUri, selectedUris) => {
        let files = [];
        if (Array.isArray(selectedUris) && selectedUris.length > 0) {
            files = selectedUris;
        } else if (fileUri) {
            files = [fileUri];
        } else {
            vscode.window.showWarningMessage('No file selected!');
            return;
        }

        await copyFiles(files, context);

        // Store the selection
        const filePaths = files.map(uri => uri.fsPath);
        updateSelectionHistory(filePaths, context);
    });

    context.subscriptions.push(copyDisposable);

    // Commands to copy previous selections
    for (let i = 1; i <= 3; i++) {
        let disposable = vscode.commands.registerCommand(`extension.copyPreviousSelection${i}`, async () => {
            const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
            if (history.length >= i) {
                const filePaths = history[i - 1];
                const fileUris = filePaths.map(filePath => vscode.Uri.file(filePath));
                await copyFiles(fileUris, context);
            } else {
                vscode.window.showWarningMessage('No selection found in history.');
            }
        });
        context.subscriptions.push(disposable);
    }

    // Initialize the context for the when clauses
    const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
}

/**
 * @param {string[]} filePaths
 * @param {vscode.ExtensionContext} context
 */
function updateSelectionHistory(filePaths, context) {
    let history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    // Add the new selection to the beginning of the history
    history.unshift(filePaths);
    // Keep only the last 3 selections
    if (history.length > 3) {
        history = history.slice(0, 3);
    }
    context.workspaceState.update(SELECTION_HISTORY_KEY, history);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
}

/**
 * @param {vscode.Uri[]} files
 * @param {vscode.ExtensionContext} context
 */
async function copyFiles(files, context) {
    if (files.length === 0) {
        vscode.window.showWarningMessage('No files to copy.');
        return;
    }

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(files[0]);
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('Could not find the workspace for the selected files.');
        return;
    }
    const workspaceFolderPath = workspaceFolder.uri.fsPath;

    let finalString = '';
    for (const file of files) {
        try {
            const fileContentBytes = await vscode.workspace.fs.readFile(file);
            const fileContent = Buffer.from(fileContentBytes).toString('utf8');
            const relativePath = path.relative(workspaceFolderPath, file.fsPath);
            finalString += `\`\`\` ${relativePath}\n${fileContent}\n\`\`\`\n\n`;
        } catch (err) {
            vscode.window.showErrorMessage(`Error reading file ${file.fsPath}: ${err}`);
        }
    }

    await vscode.env.clipboard.writeText(finalString);
    vscode.window.showInformationMessage('Selected file contents copied to clipboard!');
}

function deactivate() {}

module.exports = {
    activate,
    deactivate
};