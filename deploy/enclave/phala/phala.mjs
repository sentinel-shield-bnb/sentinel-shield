// Runs Phala's command line. It takes the key that signs on Base only as an argument, which any process
// on the server could read in the process list: here it comes in the environment, which only its own can.
if (process.env.PRIVATE_KEY && process.argv[2] === "deploy") process.argv.push("--private-key", process.env.PRIVATE_KEY);
await import("./node_modules/phala/dist/index.js");
