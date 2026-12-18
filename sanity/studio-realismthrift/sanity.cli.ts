import {defineCliConfig} from 'sanity/cli'
import {existsSync, readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'

// Only pass the public preview origin to the Studio build, never the storefront secrets.
const localEnv = '../../nextjs/.env.local'
if (!process.env.SANITY_STUDIO_PREVIEW_ORIGIN && existsSync(localEnv)) {
  const origin = parseEnv(readFileSync(localEnv, 'utf8')).SANITY_STUDIO_PREVIEW_ORIGIN
  if (origin) process.env.SANITY_STUDIO_PREVIEW_ORIGIN = origin
}

export default defineCliConfig({
  api: {
    projectId: 'unxd1ije',
    dataset: 'production'
  },
  typegen: {
    path: '../../nextjs/lib/blog.ts',
    schema: './schema.json',
    generates: '../../nextjs/types/sanity.types.ts',
    overloadClientMethods: true,
  },
  deployment: {
    appId: 'yzsls8imau8dvpulgqab7hbo',
    // Keep production Studio on the version tested and committed in package.json.
    autoUpdates: false,
  }
})
