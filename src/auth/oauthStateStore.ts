import { randomBytes } from "node:crypto"
import type { CookieOptions, Request } from "express"
import type { StateStore, StateStoreStoreCallback, StateStoreVerifyCallback } from "passport-oauth2"

const cookieOptions = (): CookieOptions => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax"
})

// ties the oauth callback to the browser that started the login, without needing sessions
// without it someone can send a victim their own callback link and get linked to the victim's account
export const oauthStateStore = (provider: string) => {
    const cookieName = `oauth_state_${provider}`

    // passport picks how to call these from their number of parameters, its types want every variant so cast
    return {
        store(req: Request, callback: StateStoreStoreCallback) {
            const state = randomBytes(32).toString("hex")
            req.res!.cookie(cookieName, state, { ...cookieOptions(), maxAge: 10 * 60 * 1000 })
            callback(null, state)
        },

        verify(req: Request, state: unknown, callback: StateStoreVerifyCallback) {
            const expected: unknown = req.cookies[cookieName]
            req.res!.clearCookie(cookieName, cookieOptions())

            if (typeof expected !== "string" || !expected || state !== expected)
                return callback(null, false, { message: "Login expired or invalid. Try again." })

            callback(null, true, undefined)
        }
    } as StateStore
}
