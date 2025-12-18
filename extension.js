const vscode = require('vscode');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const SELECTION_HISTORY_KEY = 'copyFilesToClipboard.selectionHistory';

// --- Tree Data Provider for the Custom View ---

class HistoryDataProvider {
    constructor(context) {
        this.context = context;
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
        this.activeSelectionId = null;
        this.activeEditorFilePath = null; // Track the single active file in the editor
    }

    viewSelection(selectionId) {
        this.activeSelectionId = selectionId;
        vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.viewVisible', true);
        this.refresh();
    }

    closeView() {
        this.activeSelectionId = null;
        vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.viewVisible', false);
        this.refresh();
    }

    refresh() {
        this._onDidChangeTreeData.fire(undefined);
    }

    getTreeItem(element) {
        return element;
    }

    getChildren(element) {
        if (!this.activeSelectionId) {
            return Promise.resolve([]);
        }

        const history = this.context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const activeSelection = history.find(s => s.id === this.activeSelectionId);

        if (!activeSelection) {
            return Promise.resolve([]);
        }

        if (element) { // Child nodes (files)
            const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(activeSelection.files[0] || ''));

            const selectionFiles = new Set(activeSelection.files);
            
            // Use a Set to ensure the active file path is only added once if it's not in the selection
            const displayPathsSet = new Set(activeSelection.files);
            if (this.activeEditorFilePath) {
                displayPathsSet.add(this.activeEditorFilePath);
            }
            const displayPaths = Array.from(displayPathsSet);

            // Create a sortable list of objects with relative paths
            const fileItems = displayPaths.map(filePath => ({
                filePath,
                relativePath: workspaceFolder ?
                    path.relative(workspaceFolder.uri.fsPath, filePath) :
                    path.basename(filePath)
            }));

            // Sort alphabetically by relative path
            fileItems.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

            return Promise.resolve(fileItems.map(({ filePath, relativePath }) => {
                const isInSelection = selectionFiles.has(filePath);
                const isSelectedInExplorer = filePath === this.activeEditorFilePath;

                const item = new vscode.TreeItem(relativePath, vscode.TreeItemCollapsibleState.None);
                item.resourceUri = vscode.Uri.file(filePath);

                if (isInSelection) {
                    item.contextValue = 'file'; // Enables the "Remove" context menu icon
                    if (isSelectedInExplorer) {
                        item.label = { label: relativePath, highlights: [[0, relativePath.length]] }; // Bold effect
                    }
                } else {
                    // This is the file selected in explorer but not in our set
                    item.contextValue = 'file-to-add'; // Enables the "Add" context menu icon
                    item.iconPath = new vscode.ThemeIcon('add'); // Use a neutral plus icon
                    item.description = "(Not in selection)";
                }

                item.command = {
                    command: 'historyView.revealFile',
                    title: "Reveal File",
                    arguments: [item.resourceUri]
                };

                return item;
            }));
        } else { // Root node (the selection itself)
            const rootItem = new vscode.TreeItem(activeSelection.name, vscode.TreeItemCollapsibleState.Expanded);
            rootItem.contextValue = 'history';
            rootItem.description = `(${activeSelection.files.length} files)`;
            rootItem.selectionId = activeSelection.id;
            return Promise.resolve([rootItem]);
        }
    }
}


/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {

    // --- Setup Tree View ---
    const historyDataProvider = new HistoryDataProvider(context);
    vscode.window.registerTreeDataProvider('historyView', historyDataProvider);

    const updateActiveFile = () => {
        const editor = vscode.window.activeTextEditor;
        historyDataProvider.activeEditorFilePath = editor ? editor.document.uri.fsPath : null;
        if (historyDataProvider.activeSelectionId) {
            historyDataProvider.refresh();
        }
    };

    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(updateActiveFile));

    // --- Command Registrations ---

    context.subscriptions.push(vscode.commands.registerCommand('extension.copyFilesToClipboard', async (fileUri, selectedUris) => {
        let files = getSelectedFiles(fileUri, selectedUris);
        if (!files) return;

        await copyFiles(files, context);
        const filePaths = files.map(uri => uri.fsPath);
        updateSelectionHistory(filePaths, context, `Selection from ${new Date().toLocaleTimeString()}`);
    }));

    context.subscriptions.push(vscode.commands.registerCommand('extension.copyFromHistory', async () => {
        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        if (history.length === 0) {
            vscode.window.showInformationMessage('No selection history found.');
            return;
        }

        const quickPickItems = history.map(selection => ({
            label: selection.name,
            description: `(${selection.files.length} files) - ${formatTimeAgo(selection.timestamp)}`,
            detail: selection.files.map(f => path.basename(f)).join(', '),
            selectionId: selection.id,
            buttons: [{
                iconPath: new vscode.ThemeIcon('edit'),
                tooltip: 'Edit Selection in Sidebar'
            }]
        }));

        const quickPick = vscode.window.createQuickPick();
        quickPick.items = quickPickItems;
        quickPick.placeholder = 'Select a previous file selection to copy or edit';

        quickPick.onDidAccept(async (e) => {
            const selectedItem = quickPick.selectedItems[0];
            if (selectedItem) {
                const selection = history.find(s => s.id === selectedItem.selectionId);
                await copyFiles(selection.files.map(f => vscode.Uri.file(f)), context);
                // Move the used selection to the top of the history
                updateAndReorderHistory(context, selection.id);
            }
            quickPick.hide();
        });

        quickPick.onDidTriggerItemButton(async (e) => {
            await vscode.commands.executeCommand('historyView.openInView', e.item.selectionId);
            quickPick.hide();
        });

        quickPick.onDidHide(() => quickPick.dispose());
        quickPick.show();
    }));

    // --- View-Related Commands ---

    context.subscriptions.push(vscode.commands.registerCommand('historyView.openInView', (selectionId) => {
        historyDataProvider.viewSelection(selectionId);
        updateActiveFile();
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.closeView', () => {
        historyDataProvider.closeView();
    }));

     context.subscriptions.push(vscode.commands.registerCommand('historyView.revealFile', (fileUri) => {
        vscode.commands.executeCommand('revealInExplorer', fileUri);
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.copySelection', async () => {
        if (!historyDataProvider.activeSelectionId) return;

        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const selection = history.find(s => s.id === historyDataProvider.activeSelectionId);
        if (selection) {
            // Convert file paths from history back to Uris for the copy function
            await copyFiles(selection.files.map(f => vscode.Uri.file(f)), context);
            // Move the used selection to the top of the history
            updateAndReorderHistory(context, selection.id);
            historyDataProvider.closeView();
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.renameSelection', async (historyItem) => {
        // Safely get the current name, whether label is a string or a TreeItemLabel object
        const currentName = typeof historyItem.label === 'string'
            ? historyItem.label
            : historyItem.label.label;
    
        const newName = await vscode.window.showInputBox({
            prompt: "Enter a new name for this selection",
            value: currentName
        });
    
        if (newName) {
            updateAndReorderHistory(context, historyItem.selectionId, { name: newName });
            historyDataProvider.refresh();
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.addFileFromView', async (fileItem) => {
        if (!historyDataProvider.activeSelectionId) return;

        const filePath = fileItem.resourceUri.fsPath;
        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const selection = history.find(s => s.id === historyDataProvider.activeSelectionId);

        if (selection && !selection.files.includes(filePath)) {
            const updatedFiles = [...selection.files, filePath];
            updateAndReorderHistory(context, selection.id, { files: updatedFiles });
            historyDataProvider.refresh();
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.addSelectedFiles', async (fileUri, selectedUris) => {
        if (!historyDataProvider.activeSelectionId) {
            vscode.window.showWarningMessage('There is no active LLM selection to add files to. Please use the "Copy From History..." command to open a selection for editing.');
            return;
        }

        const files = getSelectedFiles(fileUri, selectedUris);
        if (!files) return;

        const filePathsToAdd = files.map(uri => uri.fsPath);

        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const selection = history.find(s => s.id === historyDataProvider.activeSelectionId);

        if (selection) {
            // Use a Set to prevent duplicates while adding the new files
            const updatedFiles = Array.from(new Set([...selection.files, ...filePathsToAdd]));
            updateAndReorderHistory(context, selection.id, { files: updatedFiles });
            historyDataProvider.refresh();
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.removeFile', async (fileItem) => {
        if (!historyDataProvider.activeSelectionId) return;

        const filePathToRemove = fileItem.resourceUri.fsPath;
        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const selection = history.find(s => s.id === historyDataProvider.activeSelectionId);

        if (selection) {
            const updatedFiles = selection.files.filter(f => f !== filePathToRemove);
            updateAndReorderHistory(context, selection.id, { files: updatedFiles });
            historyDataProvider.refresh();
        }
    }));


    // Initialize context
    const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.viewVisible', false);
    updateActiveFile();
}

// --- Helper Functions ---

function formatTimeAgo(isoString) {
    const date = new Date(isoString);
    const now = new Date();
    const seconds = Math.round((now - date) / 1000);
    if (seconds < 60) return 'Just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
    const days = Math.round(hours / 24);
    if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`;
    return date.toLocaleDateString();
}

function getSelectedFiles(fileUri, selectedUris) {
    if (Array.isArray(selectedUris) && selectedUris.length > 0) {
        return selectedUris;
    }
    if (fileUri) {
        return [fileUri];
    }
    vscode.window.showWarningMessage('No file selected!');
    return null;
}

function updateSelectionHistory(filePaths, context, name) {
    let history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    const newEntry = {
        id: uuidv4(),
        timestamp: new Date().toISOString(),
        name: name,
        files: filePaths
    };
    history.unshift(newEntry);
    if (history.length > 20) {
        history = history.slice(0, 20);
    }
    context.workspaceState.update(SELECTION_HISTORY_KEY, history);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
}

/**
 * Updates a property of a selection and moves it to the top of the history.
 * @param {vscode.ExtensionContext} context The extension context.
 * @param {string} selectionId The ID of the selection to update.
 * @param {object} [updates] An object with properties to update (e.g., { name: 'New Name' }).
 */
function updateAndReorderHistory(context, selectionId, updates = {}) {
    let history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    const index = history.findIndex(s => s.id === selectionId);

    if (index !== -1) {
        // Get the item and remove it from its current position
        const itemToMove = history.splice(index, 1)[0];

        // Apply any updates and set a new timestamp
        const updatedItem = {
            ...itemToMove,
            ...updates,
            timestamp: new Date().toISOString()
        };

        // Add the updated item to the beginning of the array
        history.unshift(updatedItem);

        // Save the modified history
        context.workspaceState.update(SELECTION_HISTORY_KEY, history);
    }
}

async function copyFiles(files, context) {
    // This function now expects an array of vscode.Uri objects
    if (!files || files.length === 0) {
        vscode.window.showWarningMessage('No files to copy.');
        return;
    }

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(files[0]);
    if (!workspaceFolder) {
        vscode.window.showErrorMessage('Could not find a workspace for the selected files. Please open the containing folder in VS Code.');
        return;
    }
    const workspaceFolderPath = workspaceFolder.uri.fsPath;
    let finalString = '';
    let errorCount = 0;

    for (const fileUri of files) {
        try {
            const fileContentBytes = await vscode.workspace.fs.readFile(fileUri);
            const fileContent = Buffer.from(fileContentBytes).toString('utf8');
            const relativePath = path.relative(workspaceFolderPath, fileUri.fsPath);
            finalString += `\`\`\`${relativePath}\n${fileContent}\n\`\`\`\n\n`;
        } catch (err) {
            errorCount++;
            vscode.window.showErrorMessage(`Error reading file ${fileUri.fsPath}: ${err.message}`);
        }
    }

    if (errorCount > 0 && finalString.length === 0) {
        vscode.window.showErrorMessage(`Failed to read all ${errorCount} selected file(s).`);
        return;
    }

    if (finalString.length > 0) {
        await vscode.env.clipboard.writeText(finalString);
        vscode.window.showInformationMessage(`${files.length - errorCount} file(s) copied to clipboard!`);
    } else if (errorCount === 0) {
        vscode.window.showWarningMessage('No files were copied.');
    }
}


function deactivate() {}

module.exports = {
    activate,
    deactivate
};