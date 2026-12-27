// Child process for core-link: connects one Link to the mock whose port is given, destroys it once online, and
// prints 'destroyed'. The test then expects this process to exit by itself: no timer or socket of the link is left.
import { distUrl } from './paths.mjs'

const { Link } = await import(distUrl('link.js'))
const [port, passcode] = process.argv.slice(2)
const link = new Link(
	{ role: 'main', host: '127.0.0.1', port: Number(port), passcode, livenessSeconds: () => 5 },
	{
		log() {},
		changed(l) {
			if (l.online) {
				setImmediate(() => {
					link.destroy()
					console.log('destroyed')
				})
			}
		},
		state() {},
		lateReply() {},
	},
)
link.start()
