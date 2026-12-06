const RENDERER_EXIT_MESSAGE = 'Renderer process gone';

/**
 * Log why a window's renderer terminated, without prompt or conversation content.
 */
function registerRendererExitDiagnostics(webContents, { hasActiveActionRun, log }) {
    const handleRendererGone = (_event, details) => {
        const { exitCode, reason } = details;
        const diagnostic = { actionRunActive: hasActiveActionRun(), exitCode, reason };
        log(RENDERER_EXIT_MESSAGE, diagnostic);
    };
    webContents.on('render-process-gone', handleRendererGone);
}

module.exports = { registerRendererExitDiagnostics };
