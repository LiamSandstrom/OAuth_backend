import { describe, it, expect, vi, beforeEach } from "vitest"
import request from "supertest"
import jwt from "jsonwebtoken"
import passport from "passport"
import { app } from "../../src/app.js"
import { getAccountWithUser, linkAccountToUser } from "../../src/repos/userRepository.js"

vi.mock("../../src/repos/userRepository.js")

type FakeableStrategy = {
    _oauth2: { getOAuthAccessToken: (code: string, params: object, cb: (...args: unknown[]) => void) => void }
    userProfile: (token: string, cb: (err: null, profile: object) => void) => void
}

const getStrategy = (provider: string) =>
    (passport as unknown as { _strategy: (name: string) => FakeableStrategy })._strategy(provider)

const loginCookie = `jwt_token=${jwt.sign({ id: 1, role: "USER" }, process.env.JWT_SECRET!)}`

const startLogin = async (provider: string) => {
    const res = await request(app).get(`/auth/${provider}`)
    const setCookie = res.headers["set-cookie"][0]
    return {
        state: new URL(res.headers.location).searchParams.get("state")!,
        setCookie,
        cookie: setCookie.split(";")[0]
    }
}

const callback = (provider: string, query: object, cookies: string[]) =>
    request(app)
        .get(`/auth/${provider}/callback`)
        .query({ code: "code", ...query })
        .set("Cookie", cookies.join("; "))

describe.each(["google", "github"])("%s oauth state", provider => {
    const strategy = getStrategy(provider)
    let exchangeCode: ReturnType<typeof vi.fn>

    beforeEach(() => {
        vi.resetAllMocks()
        vi.mocked(getAccountWithUser).mockResolvedValue(null)
        exchangeCode = vi.fn((_code, _params, cb) => cb(null, "token", "", {}))
        strategy._oauth2.getOAuthAccessToken = exchangeCode as never
        strategy.userProfile = (_token, cb) => cb(null, { provider, id: "provider-id" })
    })

    const expectRejected = (res: request.Response) => {
        expect(res.status).toBe(302)
        expect(res.headers.location).toMatch(/^\/auth\/failure/)
        expect(exchangeCode).not.toHaveBeenCalled()
        expect(linkAccountToUser).not.toHaveBeenCalled()
    }

    it("sends the state to the provider and keeps it in an httpOnly cookie", async () => {
        const { state, setCookie } = await startLogin(provider)
        expect(state).toMatch(/^[0-9a-f]{64}$/)
        expect(setCookie).toContain(`oauth_state_${provider}=${state}`)
        expect(setCookie).toContain("HttpOnly")
        expect(setCookie).toContain("SameSite=Lax")
    })

    it("does not link an attacker's account when a logged in victim opens their callback link", async () => {
        const attacker = await startLogin(provider)

        expectRejected(await callback(provider, {}, [loginCookie]))
        expectRejected(await callback(provider, { state: attacker.state }, [loginCookie]))
    })

    it("rejects the attacker's state when the victim has a login of their own in progress", async () => {
        const attacker = await startLogin(provider)
        const victim = await startLogin(provider)

        expectRejected(await callback(provider, { state: attacker.state }, [loginCookie, victim.cookie]))
    })

    it("links the account and clears the state when the same browser finishes the login", async () => {
        vi.mocked(linkAccountToUser).mockResolvedValue({} as never)
        const { state, cookie } = await startLogin(provider)

        const res = await callback(provider, { state }, [loginCookie, cookie])

        expect(res.headers.location).toBe("/users/protected")
        expect(linkAccountToUser).toHaveBeenCalledWith({ provider, providerId: "provider-id" }, 1)
        expect(res.headers["set-cookie"][0]).toMatch(new RegExp(`^oauth_state_${provider}=;.*Expires=Thu, 01 Jan 1970`))
    })
})
