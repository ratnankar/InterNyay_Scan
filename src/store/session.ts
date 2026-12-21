import { create } from 'zustand'
import { authApi, type AccountType } from '@/api/endpoints'
import { setUnauthorizedHandler } from '@/api/http'
import type { User } from '@/api/types'
import { googleSignOut } from '@/auth/google'
import { clearToken, getToken, setToken } from '@/auth/token'
import { kvGet, kvSet, wipeLocalData } from '@/db'
import { clearDownloads } from '@/api/files'

type SessionState = {
  status: 'loading' | 'signedOut' | 'signedIn'
  user: User | null
  restore: () => Promise<void>
  signIn: (email: string, password: string, accountType: AccountType) => Promise<void>
  signInWithGoogle: (idToken: string, accountType: AccountType) => Promise<void>
  signOut: () => Promise<void>
}

export const useSession = create<SessionState>((set) => ({
  status: 'loading',
  user: null,
  restore: async () => {
    try {
      const token = await getToken()
      if (!token) {
        set({ status: 'signedOut', user: null })
        return
      }
      const cachedUser = await kvGet('user')
      if (cachedUser) {
        try {
          set({ status: 'signedIn', user: JSON.parse(cachedUser) as User })
          return
        } catch {
          // The saved profile is unreadable: sign in again.
        }
      }
      // A token without a usable profile cannot restore a session, so do not keep it.
      await clearToken()
    } catch {
      // storage unavailable: fall through to signed out
    }
    set({ status: 'signedOut', user: null })
  },
  signIn: async (email, password, accountType) => {
    const result = await authApi.login(email.trim(), password, accountType)
    await setToken(result.token)
    await kvSet('user', JSON.stringify(result.user))
    set({ status: 'signedIn', user: result.user })
  },
  signInWithGoogle: async (idToken, accountType) => {
    const result = await authApi.google(idToken, accountType)
    await setToken(result.token)
    await kvSet('user', JSON.stringify(result.user))
    set({ status: 'signedIn', user: result.user })
  },
  signOut: async () => {
    // Whatever fails while clearing local data, the person ends up signed out and never stuck signed in.
    try {
      await googleSignOut()
      await clearToken()
      await wipeLocalData()
      clearDownloads()
    } finally {
      set({ status: 'signedOut', user: null })
    }
  },
}))

setUnauthorizedHandler(() => {
  if (useSession.getState().status === 'signedIn') {
    useSession.getState().signOut().catch(() => undefined)
  }
})
