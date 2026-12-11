const { runNpm } = require('./build_windows');

/** Builds React, then packages the Ubuntu/Debian installer. */
async function buildLinux(runNpmImplementation = runNpm) {
    await runNpmImplementation(['run', 'build', '--prefix', 'app']);
    await runNpmImplementation(['run', 'package:linux', '--prefix', 'desktop']);
}

if (require.main === module) {
    buildLinux().catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}

module.exports = { buildLinux };
