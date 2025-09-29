const vscode = require('vscode');
const path = require('path');
const { v4: uuidv4 } = require('uuid'); // Use a UUID for unique IDs

const SELECTION_HISTORY_KEY = 'copyFilesToClipboard.selectionHistory';

// --- Tree Data Provider for the Custom View ---

class HistoryDataProvider {
    constructor(context) {
        this.context = context;
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
        this.activeSelectionId = null;
    }

    /**
     * @param {string} selectionId
     */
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
        this._onDidChangeTreeData.fire();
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
            const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(element.filePaths[0]));
            return Promise.resolve(element.filePaths.map(filePath => {
                const relativePath = workspaceFolder ?
                    path.relative(workspaceFolder.uri.fsPath, filePath) :
                    path.basename(filePath);

                const item = new vscode.TreeItem(relativePath, vscode.TreeItemCollapsibleState.None);
                item.resourceUri = vscode.Uri.file(filePath);
                item.contextValue = 'file';
                item.command = {
                    command: 'historyView.revealFile',
                    title: "Reveal File",
                    arguments: [item.resourceUri]
                };
                // Highlight if it's the active file
                if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.fsPath === filePath) {
                     item.iconPath = new vscode.ThemeIcon('file-code');
                     item.description = "(active)";
                } else {
                     item.iconPath = new vscode.ThemeIcon('file');
                }

                return item;
            }));
        } else { // Root node (the selection itself)
            const rootItem = new vscode.TreeItem(activeSelection.name, vscode.TreeItemCollapsibleState.Expanded);
            rootItem.contextValue = 'history';
            rootItem.description = `(${activeSelection.files.length} files)`;
            rootItem.filePaths = activeSelection.files; // Pass files to children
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

    vscode.window.onDidChangeActiveTextEditor(() => {
        if(historyDataProvider.activeSelectionId) {
            historyDataProvider.refresh();
        }
    });

    // --- Command Registrations ---

    // (Original) Copy selected files to clipboard
    context.subscriptions.push(vscode.commands.registerCommand('extension.copyFilesToClipboard', async (fileUri, selectedUris) => {
        let files = getSelectedFiles(fileUri, selectedUris);
        if (!files) return;

        await copyFiles(files, context);
        const filePaths = files.map(uri => uri.fsPath);
        updateSelectionHistory(filePaths, context, `Selection from ${new Date().toLocaleTimeString()}`);
    }));

    // (Updated) Show history quick pick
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

        quickPick.onDidAccept(async () => {
            const selectedItem = quickPick.selectedItems[0];
            if (selectedItem) {
                const selection = history.find(s => s.id === selectedItem.selectionId);
                await copyFiles(selection.files.map(f => vscode.Uri.file(f)), context);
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

    // --- New View-Related Commands ---

    context.subscriptions.push(vscode.commands.registerCommand('historyView.openInView', (selectionId) => {
        historyDataProvider.viewSelection(selectionId);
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
            await copyFiles(selection.files.map(f => vscode.Uri.file(f)), context);
            historyDataProvider.closeView();
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.renameSelection', async (historyItem) => {
        const newName = await vscode.window.showInputBox({
            prompt: "Enter a new name for this selection",
            value: historyItem.label
        });

        if (newName) {
            updateSelectionProperty(context, historyItem.selectionId, 'name', newName);
            historyDataProvider.refresh();
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.addFile', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage("No active file editor to add.");
            return;
        }
        if (!historyDataProvider.activeSelectionId) return;

        const filePath = editor.document.uri.fsPath;
        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const selection = history.find(s => s.id === historyDataProvider.activeSelectionId);

        if (selection && !selection.files.includes(filePath)) {
            const updatedFiles = [...selection.files, filePath];
            updateSelectionProperty(context, selection.id, 'files', updatedFiles);
            historyDataProvider.refresh();
        } else {
             vscode.window.showWarningMessage("File is already in the selection.");
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('historyView.removeFile', async (fileItem) => {
        if (!historyDataProvider.activeSelectionId) return;

        const filePathToRemove = fileItem.resourceUri.fsPath;
        const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
        const selection = history.find(s => s.id === historyDataProvider.activeSelectionId);

        if (selection) {
            const updatedFiles = selection.files.filter(f => f !== filePathToRemove);
            updateSelectionProperty(context, selection.id, 'files', updatedFiles);
            historyDataProvider.refresh();
        }
    }));


    // Initialize the context for the when clauses
    const history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.viewVisible', false);
}

// --- Helper Functions ---

/**
 * @param {string} isoString
 * @returns {string}
 */
function formatTimeAgo(isoString) {
    const date = new Date(isoString);
    const now = new Date();
    const seconds = Math.round((now - date) / 1000);
    const minutes = Math.round(seconds / 60);
    const hours = Math.round(minutes / 60);
    const days = Math.round(hours / 24);

    if (seconds < 60) return 'Just now';
    if (minutes < 60) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
    if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
    if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`;
    return date.toLocaleDateString();
}

/**
 * @param {vscode.Uri | undefined} fileUri
 * @param {vscode.Uri[] | undefined} selectedUris
 * @returns {vscode.Uri[]|null}
 */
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

/**
 * @param {string[]} filePaths
 * @param {vscode.ExtensionContext} context
 * @param {string} name
 */
function updateSelectionHistory(filePaths, context, name) {
    let history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    const newEntry = {
        id: uuidv4(),
        timestamp: new Date().toISOString(),
        name: name,
        files: filePaths
    };
    history.unshift(newEntry);
    if (history.length > 10) { // Increased history limit
        history = history.slice(0, 10);
    }
    context.workspaceState.update(SELECTION_HISTORY_KEY, history);
    vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
}

/**
 * @param {vscode.ExtensionContext} context
 * @param {string} selectionId
 * @param {string} property
 * @param {any} value
 */
function updateSelectionProperty(context, selectionId, property, value) {
    let history = context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    const index = history.findIndex(s => s.id === selectionId);
    if (index !== -1) {
        history[index][property] = value;
        // Also update timestamp on modification
        history[index].timestamp = new Date().toISOString();
        context.workspaceState.update(SELECTION_HISTORY_KEY, history);
    }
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
            finalString += `\`\`\`${relativePath}\n${fileContent}\n\`\`\`\n\n`;
        } catch (err) {
            vscode.window.showErrorMessage(`Error reading file ${file.fsPath}: ${err}`);
        }
    }
    await vscode.env.clipboard.writeText(finalString);
    vscode.window.showInformationMessage(`${files.length} file(s) copied to clipboard!`);
}

function deactivate() {}

module.exports = {
    activate,
    deactivate
};