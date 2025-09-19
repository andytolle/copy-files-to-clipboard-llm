const vscode = require('vscode');
const path = require('path');

const SELECTION_HISTORY_KEY = 'copyFilesToClipboard.selectionHistory';

/**
 * A helper function to format a date into a "time ago" string.
 * @param {string} isoString The ISO string of the date to format.
 * @returns {string} A formatted string like "5 minutes ago".
 */
function formatTimeAgo(isoString) {
    const date = new Date(isoString);
    const now = new Date();
    const seconds = Math.round((now - date) / 1000);
    const minutes = Math.round(seconds / 60);
    const hours = Math.round(minutes / 60);
    const days = Math.round(hours / 24);

    if (seconds < 60) {
        return 'Just now';
    } else if (minutes < 60) {
        return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
    } else if (hours < 24) {
        return `${hours} hour${hours > 1 ? 's' : ''} ago`;
    } else if (days < 7) {
        return `${days} day${days > 1 ? 's' : ''} ago`;
    }

    // Fallback for dates older than a week
    return date.toLocaleDateString();
}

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

    // Command to show the history and copy a previous selection
    let historyDisposable = vscode.commands.registerCommand('extension.copyFromHistory', async () => {
        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        if (history.length === 0) {
            vscode.window.showInformationMessage('No selection history found.');
            return;
        }

        const quickPickLabels = ["Last Selection", "Previous Selection", "Oldest Selection"];

        const quickPickItems = history.map((selection, index) => {
            // Find the common workspace folder for the selected files to create relative paths
            const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(selection.files[0]));
            const fileList = selection.files.map(filePath => {
                if (workspaceFolder) {
                    // Display the path relative to the workspace root for clarity
                    return path.relative(workspaceFolder.uri.fsPath, filePath);
                }
                // Fallback to the base name if not in a workspace
                return path.basename(filePath);
            }).join(' | '); // Use a separator for the single-line detail view

            return {
                label: quickPickLabels[index] || `Selection ${index + 1}`, // Main title
                description: `(${formatTimeAgo(selection.timestamp)})`,      // "Time ago" next to the title
                detail: fileList,                                     // List of files below the title
                filePaths: selection.files
            };
        });

        const selectedItem = await vscode.window.showQuickPick(quickPickItems, {
            placeHolder: 'Select a previous file selection to copy'
        });

        if (selectedItem) {
            const fileUris = selectedItem.filePaths.map(filePath => vscode.Uri.file(filePath));
            await copyFiles(fileUris, context);
        }
    });

    context.subscriptions.push(historyDisposable);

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

    const newEntry = {
        timestamp: new Date().toISOString(),
        files: filePaths
    };

    history.unshift(newEntry);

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