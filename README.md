# companion-module-omnino-omninosync

Controls [OmninoSync](https://omninosync.com) from [Bitfocus Companion](https://bitfocus.io/companion): fire and follow cues, watch countdowns, run the screens' volume, brightness and blackout, and see server and screen health on Stream Deck buttons.

See [HELP.md](./companion/HELP.md) for setting up and using the module, and [LICENSE](./LICENSE).

## Developing

Node 22 and Yarn 4 (`corepack enable`), as `package.json` asks for.

| Command        | What it does                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `yarn`         | Installs what the module needs                                                                                                       |
| `yarn build`   | Builds the module into `dist/`, enough for Companion to load it                                                                      |
| `yarn dev`     | Builds again at every change                                                                                                         |
| `yarn lint`    | Checks the code with ESLint and Prettier                                                                                             |
| `yarn test`    | Builds, then runs the tests: about two minutes, against a mock server on 127.0.0.1. No OmninoSync server and no Companion are needed |
| `yarn package` | Makes the package that Companion can import                                                                                          |

To try the module in Companion, set the folder that holds this one as the developer modules path in Companion's launcher.

## Licence

MIT, see [LICENSE](./LICENSE).
