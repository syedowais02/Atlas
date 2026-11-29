if (!process.env.ATLAS_BACKEND_ORIGIN) throw new Error('Set ATLAS_BACKEND_ORIGIN to your Render HTTPS origin.');
const origin = new URL(process.env.ATLAS_BACKEND_ORIGIN);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
  throw new Error('ATLAS_BACKEND_ORIGIN must be an HTTPS origin without credentials, path or query.');
}

export const config = {
  framework: null,
  buildCommand: 'node scripts/build-frontend.mjs',
  outputDirectory: 'web',
  rewrites: [
    {source:'/data.json',destination:origin.origin+'/api/events'},
    {source:'/api/status',destination:origin.origin+'/api/status'}
  ]
};
