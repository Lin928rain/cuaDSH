import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { registerCuaTool } from './tool.js'

export const name = 'cuaDSH'
export const inject = ['tools']

const run = promisify(execFile)

export function apply(ctx, config = {}) {
  const controller = new AbortController()
  ctx.effect(function* () {
    yield () => controller.abort()
  }, 'cuaDSH startup')

  // Run startup alongside DSH boot. A CUA failure should leave the profile usable.
  const executable = findDriver(config.driverPath)
  const startup = executable.then(path => startDriver(path, controller.signal)).catch(error => {
    if (!controller.signal.aborted) console.warn(`[cuaDSH] ${error.message}`)
  })
  registerCuaTool(ctx, async () => {
    await startup
    return executable
  })
}

async function startDriver(executable, shutdown) {
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(15_000)])
  const options = { signal, windowsHide: true, timeout: 4_000 }

  const state = await driverStatus(executable, options)
  if (state === 'running') {
    console.info('[cuaDSH] Reusing the running Cua Driver daemon.')
    return
  }

  // Reuse the existing scheduled task's interactive session and launch settings.
  const source = state === 'starting' ? 'an existing Cua launch' : await launchDriver(executable, options)
  try {
    while ((await driverStatus(executable, options)) !== 'running') {
      await delay(250, undefined, { signal })
    }
  } catch (error) {
    if (signal.aborted && !shutdown.aborted) {
      throw new Error(`Cua Driver did not become ready via ${source}. Run cua-driver doctor to check the installation.`, { cause: error })
    }
    throw error
  }
  console.info(`[cuaDSH] Cua Driver is ready via ${source}.`)
}

async function launchDriver(executable, options) {
  const { stdout } = await run(executable, ['autostart', 'status'], options)
  switch (stdout.trim()) {
    case 'not-registered': {
      options.signal.throwIfAborted()
      const child = spawn(executable, ['serve'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      await once(child, 'spawn')
      child.unref()
      return 'cua-driver serve'
    }
    case 'registered (not running)':
      await run(executable, ['autostart', 'kick'], options)
      return 'the Cua scheduled task'
    case 'registered (running)':
      return 'the Cua scheduled task'
    default:
      throw new Error(`Unrecognized Cua autostart status: ${stdout.trim()}`)
  }
}

async function driverStatus(executable, options) {
  try {
    const { stdout } = await run(executable, ['status'], options)
    if (/^Cua Driver daemon is running\s*$/m.test(stdout)) return 'running'
    throw new Error('Unrecognized output from cua-driver status.')
  } catch (error) {
    if (error.code === 1) {
      const output = `${error.stdout ?? ''}\n${error.stderr ?? ''}`
      if (/^Cua Driver daemon is not running\s*$/m.test(output)) return 'stopped'
      if (/^Cua Driver daemon is starting\s*$/m.test(output)) return 'starting'
    }
    throw error
  }
}

async function findDriver(configuredPath) {
  if (process.platform !== 'win32') throw new Error('This cuaDSH release supports Windows.')

  if (configuredPath !== undefined) {
    if (typeof configuredPath !== 'string' || !isAbsolute(configuredPath)) {
      throw new Error('driverPath must be an absolute path to cua-driver.exe.')
    }
    return configuredPath
  }

  const candidates = (process.env.PATH ?? '').split(delimiter)
    .map(directory => directory.replace(/^"(.*)"$/, '$1'))
    .filter(directory => isAbsolute(directory))
    .map(directory => join(directory, 'cua-driver.exe'))
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    candidates.push(
      join(localAppData, 'Programs', 'Cua', 'cua-driver', 'bin', 'cua-driver.exe'),
      join(localAppData, 'Programs', 'trycua', 'cua-driver-rs', 'bin', 'cua-driver.exe'),
    )
  }

  for (const candidate of candidates) {
    if ((await stat(candidate, { throwIfNoEntry: false }))?.isFile()) return candidate
  }
  throw new Error('cua-driver.exe was not found. Install Cua Driver, add it to PATH, or set driverPath.')
}
