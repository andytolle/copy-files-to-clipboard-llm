// HistoryManager.js
const vscode = require('vscode');
const SELECTION_HISTORY_KEY = 'copyFilesToClipboard.selectionHistory';

class HistoryManager {
    constructor(context) {
        this.context = context;
    }

    getHistory() {
        return this.context.workspaceState.get(SELECTION_HISTORY_KEY, []);
    }

    async updateHistory(history) {
        await this.context.workspaceState.update(SELECTION_HISTORY_KEY, history);
        vscode.commands.executeCommand('setContext', 'copy-files-to-clipboard-llm.historySize', history.length);
    }

    async addHistoryEntry(files) {
        const history = this.getHistory();
        const newEntry = {
            id: new Date().toISOString(), // Unique ID
            name: `Selection from ${new Date().toLocaleString()}`, // Default name
            files: files.map(uri => uri.fsPath),
        };
        history.unshift(newEntry);
        if (history.length > 10) { // Increase history limit
            history.pop();
        }
        await this.updateHistory(history);
    }

    async updateHistoryEntry(entryId, newName, newFiles) {
        const history = this.getHistory();
        const entryIndex = history.findIndex(e => e.id === entryId);
        if (entryIndex > -1) {
            history[entryIndex].name = newName;
            history[entryIndex].files = newFiles;
            await this.updateHistory(history);
        }
    }
}

module.exports = { HistoryManager };