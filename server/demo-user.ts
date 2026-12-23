/**
 * Sign-in for the invented studio only. A real database starts empty and asks for the setup code.
 * A demo on the internet takes its password from DEMO_PASSWORD, because this one is in open code.
 */
export const DEMO = { login: 'demo', coach: 'coach', password: process.env.DEMO_PASSWORD || 'fatifit-demo-only' }
