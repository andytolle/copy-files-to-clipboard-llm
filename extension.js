const vscode = require('vscode');
const path = require('path');
const { HistoryManager } = require('./HistoryManager');
const { EditableHistoryViewProvider } = require('./EditableHistoryViewProvider');

/**
 * Reads the content of the given files, formats them with their relative paths,
 * and copies the final string to the clipboard.
 * @param {vscode.Uri[]} files An array of file URIs to copy.
 * @param {vscode.ExtensionContext} context The extension context.
 */
async function copyFilesToClipboard(files, context) {
    if (files.length === 0) {
        vscode.window.showWarningMessage('No files in the selection set to copy.');
        return;
    }

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(files[0]);
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('Could not find a workspace for the selected files. Please open a folder.');
        return;
    }
    const workspaceFolderPath = workspaceFolder.uri.fsPath;

    let finalString = '';
    for (const file of files) {
        try {
            const fileContentBytes = await vscode.workspace.fs.readFile(file);
            const fileContent = Buffer.from(fileContentBytes).toString('utf8');
            const relativePath = path.relative(workspaceFolderPath, file.fsPath);
            finalString += `\`\`\`${relativePath}\n${fileContent}\n\`\`\`\n\n`;
        } catch (err) {
            vscode.window.showErrorMessage(`Error reading file ${file.fsPath}: ${err.message}`);
        }
    }

    if (finalString) {
        await vscode.env.clipboard.writeText(finalString);
        vscode.window.showInformationMessage(`${files.length} file(s) copied to clipboard!`);
    }
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
    // --- INITIALIZATION ---
    const historyManager = new HistoryManager(context);
    const editorViewProvider = new EditableHistoryViewProvider();

    // Register the Tree View for the editor. It will only be visible when the
    // 'selectionHistory.isEditing' context is true.
    vscode.window.createTreeView('selectionSetEditorView', {
        treeDataProvider: editorViewProvider
    });


    // --- COMMAND REGISTRATIONS ---

    // 1. "Copy Files and Create Selection Set"
    // This is the primary command to create a new, named selection set from the explorer.
    context.subscriptions.push(vscode.commands.registerCommand('extension.copyFilesToClipboard', async (fileUri, selectedUris) => {
        let files = [];
        if (Array.isArray(selectedUris) && selectedUris.length > 0) {
            files = selectedUris;
        } else if (fileUri) {
            files = [fileUri];
        }

        if (files.length === 0) {
            vscode.window.showWarningMessage('No file selected!');
            return;
        }

        await copyFilesToClipboard(files, context);
        await historyManager.addHistoryEntry(files);
    }));

    // 2. "Copy From Selection Set..."
    // This command opens a Quick Pick to let the user either quick-copy a set
    // or enter the editing mode for that set.
    context.subscriptions.push(vscode.commands.registerCommand('extension.copyFromHistory', async () => {
        const history = historyManager.getHistory();
        if (history.length === 0) {
            vscode.window.showInformationMessage('No selection sets found. Create one first!');
            return;
        }

        const quickPick = vscode.window.createQuickPick();
        quickPick.title = 'Select a set to copy, or edit it';
        quickPick.items = history.map(entry => ({
            label: entry.name,
            description: `${entry.files.length} files`,
            detail: entry.files.map(p => path.basename(p)).join(' | '),
            historyEntry: entry, // Attach the full data object
            buttons: [{
                iconPath: new vscode.ThemeIcon('edit'),
                tooltip: 'Edit this selection set'
            }]
        }));

        // Handles a direct click on an item (quick copy)
        quickPick.onDidAccept(() => {
            const selected = quickPick.selectedItems[0];
            if (selected) {
                const uris = selected.historyEntry.files.map(f => vscode.Uri.file(f));
                copyFilesToClipboard(uris, context);
            }
            quickPick.hide();
        });

        // Handles a click on the 'edit' button
        quickPick.onDidTriggerItemButton(e => {
            // Load the selected item into our editor view and make it visible
            editorViewProvider.load(e.item.historyEntry);
            quickPick.hide();
        });

        quickPick.onDidHide(() => quickPick.dispose());
        quickPick.show();
    }));

    // 3. "Rename Set"
    // This command is available in the title bar of the editor view.
    context.subscriptions.push(vscode.commands.registerCommand('selectionSet.rename', () => {
        editorViewProvider.rename();
    }));

    // 4. "Add to Active Selection Set"
    // This command appears in the File Explorer's context menu when the editor is active.
    context.subscriptions.push(vscode.commands.registerCommand('selectionSet.addFile', (uri) => {
        editorViewProvider.addFile(uri);
    }));


    // 5. "Remove File from Set"
    // This command appears in the context menu of an item in our editor view.
    context.subscriptions.push(vscode.commands.registerCommand('selectionSet.removeFile', (treeItem) => {
        editorViewProvider.removeFile(treeItem);
    }));

    // 6. "Copy Set to Clipboard and Close"
    // This is the final action in the editor view, saving changes and copying.
    context.subscriptions.push(vscode.commands.registerCommand('selectionSet.saveAndCopy', async () => {
        if (editorViewProvider.currentItem) {
            const { id, name, files } = editorViewProvider.currentItem;
            
            // Persist the changes to workspace state
            await historyManager.updateHistoryEntry(id, name, files);
            
            // Perform the copy action
            const uris = files.map(f => vscode.Uri.file(f));
            await copyFilesToClipboard(uris, context);

            // Hide the editor view and reset its state
            editorViewProvider.unload();
            vscode.window.showInformationMessage(`Selection set "${name}" updated and copied!`);
        }
    }));

    // --- INITIAL CONTEXT SETUP ---
    // Initialize the context key for the 'when' clauses in package.json
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', historyManager.getHistory().length);
    // Ensure the editor is hidden on startup
    vscode.commands.executeCommand('setContext', 'selectionHistory.isEditing', false);
}

/**
 * This function is called when the extension is deactivated.
 */
function deactivate() {
    // Clean up context keys to ensure the UI is reset on reload
    vscode.commands.executeCommand('setContext', 'selectionHistory.isEditing', false);
}

module.exports = {
    activate,
    deactivate
};