// EditableHistoryViewProvider.js
const vscode = require('vscode');
const path = require('path');

class EditableHistoryViewProvider {
    constructor() {
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
        this.currentItem = null;
    }

    refresh() {
        this._onDidChangeTreeData.fire();
    }

    /**
     * @param {object} historyItem The history item to load into the editor.
     */
    async load(historyItem) { // Make the function async
        this.currentItem = JSON.parse(JSON.stringify(historyItem));
        
        // 1. Set the context that makes our view available to be shown
        await vscode.commands.executeCommand('setContext', 'selectionHistory.isEditing', true);
        
        // 2. Programmatically focus on our view. This will automatically open the
        //    correct sidebar container and reveal the view.
        await vscode.commands.executeCommand('selectionSetEditorView.focus');

        // 3. Refresh the view's content (this might be redundant if focus triggers it, but it's safe)
        this.refresh();
    }

    unload() {
        this.currentItem = null;
        this.refresh();
        vscode.commands.executeCommand('setContext', 'selectionHistory.isEditing', false);
    }

    getTreeItem(element) {
        return element;
    }

    getChildren(element) {
        if (!this.currentItem) {
            return Promise.resolve([]);
        }
        // This is a flat list, so we only return children if element is undefined (the root)
        if (!element) {
            return Promise.resolve(this.currentItem.files.map(filePath => {
                const treeItem = new vscode.TreeItem(vscode.Uri.file(filePath));
                treeItem.label = path.basename(filePath);
                treeItem.description = path.dirname(path.relative(vscode.workspace.workspaceFolders[0].uri.fsPath, filePath));
                treeItem.iconPath = vscode.ThemeIcon.File;
                treeItem.command = {
                    command: 'vscode.open',
                    title: "Open File",
                    arguments: [vscode.Uri.file(filePath)]
                };
                return treeItem;
            }));
        }
        return Promise.resolve([]);
    }
    
    // --- Methods for Commands ---

    addFile(uri) {
        if (this.currentItem && uri) {
            const filePath = uri.fsPath;
            if (!this.currentItem.files.includes(filePath)) {
                this.currentItem.files.push(filePath);
                this.refresh();
            }
        }
    }

    removeFile(treeItem) {
        if (this.currentItem && treeItem) {
            const filePathToRemove = treeItem.resourceUri.fsPath;
            this.currentItem.files = this.currentItem.files.filter(f => f !== filePathToRemove);
            this.refresh();
        }
    }

    async rename() {
        if (!this.currentItem) return;
        const newName = await vscode.window.showInputBox({
            prompt: "Enter a new name for this selection set",
            value: this.currentItem.name
        });
        if (newName) {
            this.currentItem.name = newName;
            // The view doesn't show the name, so no refresh needed, but you could add it to the title
        }
    }
}

module.exports = { EditableHistoryViewProvider };