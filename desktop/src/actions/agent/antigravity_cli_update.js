const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const UPDATE_TIMEOUT_MS = 120_000;

async function updateAntigravityCli(execute = promisify(execFile)) {
    try {
        await execute('agy', ['update'], { timeout: UPDATE_TIMEOUT_MS, windowsHide: true });
    } catch (error) {
        throw new Error(error.code === 'ENOENT' ? 'Antigravity CLI not found. Install agy.' : 'Antigravity update failed. Run agy update to diagnose.');
    }
}

module.exports = { updateAntigravityCli };
