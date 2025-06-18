const vscode = require('vscode');

/**
 * This function is called when the extension is activated.
 * It registers a command that, when run from the Explorer context menu,
 * collects the contents of the selected files, formats them into a single
 * string, and writes that string to the clipboard.
 */
function activate(context) {
	// The command identifier must match what you later register in package.json.
	let disposable = vscode.commands.registerCommand('extension.copyFilesToClipboard', async (fileUri, selectedUris) => {
		// The command may be invoked with a single fileUri or an array of selected URIs.
		let files = [];
		if (Array.isArray(selectedUris) && selectedUris.length > 0) {
			files = selectedUris;
		} else if (fileUri) {
			files = [fileUri];
		} else {
			vscode.window.showWarningMessage('No file selected!');
			return;
		}

		// Build the final string.
		// We start with triple-double quotes on a separate line.
		let finalString = '';
		for (const file of files) {
			try {
				// Read the file as bytes and convert to UTF-8 string.
				const fileContentBytes = await vscode.workspace.fs.readFile(file);
				const fileContent = Buffer.from(fileContentBytes).toString('utf8');
				// Get just the file name from the full path.
				const fileName = file.path.substring(file.path.lastIndexOf('/') + 1);
				// Append the formatted content.
				finalString += `\`\`\`\n${fileName}\n${fileContent}\n\`\`\`\n\n`;
			} catch (err) {
				vscode.window.showErrorMessage(`Error reading file ${file.fsPath}: ${err}`);
			}
		}

		// Copy the final string to the clipboard.
		await vscode.env.clipboard.writeText(finalString);
		vscode.window.showInformationMessage('Selected file contents copied to clipboard!');
	});

	context.subscriptions.push(disposable);
}

function deactivate() {}

module.exports = {
	activate,
	deactivate
};