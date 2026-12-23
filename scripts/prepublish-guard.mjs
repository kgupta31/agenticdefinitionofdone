// Runs before `npm publish` (see "prepublishOnly" in package.json). Publishing is refused unless the
// owner has deliberately opted in, so a stray `npm publish` can never put this package on npm.
if (process.env.AGENTICDONE_ALLOW_PUBLISH !== 'yes') {
  console.error('Publishing is locked on purpose. This package has not been approved for npm yet.');
  console.error('When you are ready: AGENTICDONE_ALLOW_PUBLISH=yes npm publish');
  process.exit(1);
}
