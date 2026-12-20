/**
 * Hosts the native SwiftUI Tools/Resources page on the iPhone wrapper.
 *
 * One list holds the tools and the link directory. A tool with its own site
 * opens in Safari; Media Forensics hands back to the app.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { TOOLS_LIST } from '../components/toolsList'
import { RESOURCE_SECTIONS } from '../components/ResourcesView'
import { isNativeApp } from '../lib/nativePlatform'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { subscribeStorageBudget } from '../lib/storageBudget'
import { createSecureDrop } from '../lib/secureDrops'

const GoodPhone = registerPlugin('GoodPhone')

function fileFromBase64(base64, name, mime) {
  const binary = atob(String(base64 || ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], name || 'Secure drop.bin', { type: mime || 'application/octet-stream' })
}

function dropPayload(user, budget, state) {
  const signedIn = Boolean(user?.uid)
  const canUpload = signedIn && (budget ? budget.canUpload !== false : true)
  let message = ''
  if (!signedIn) message = 'Sign in to create a secure drop. Opening a drop link works without an account.'
  else if (budget?.paused && !canUpload) message = String(budget.message || 'Uploads are paused.')
  return {
    signedIn,
    canUpload,
    message,
    link: String(state.link || ''),
    error: String(state.error || ''),
    busy: Boolean(state.busy),
  }
}

function plainTools() {
  return TOOLS_LIST.map((tool) => ({
    id: tool.id,
    title: tool.title,
    desc: tool.desc || '',
    embedUrl: tool.embedUrl || '',
    apiDocsUrl: tool.apiDocsUrl || '',
    native: tool.native === 'forensics' ? 'forensics' : '',
  }))
}

function plainSections() {
  return RESOURCE_SECTIONS.map((section) => ({
    id: section.id,
    title: String(section.title || '').replace(/^[^A-Za-z0-9]+/, ''),
    items: (section.items || []).map((item) => ({
      name: item.name || '',
      url: item.url || '',
      desc: item.desc || '',
      embed: Boolean(item.embed),
    })),
  })).filter((section) => section.title && section.items.length)
}

export default function MobileToolsNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  const { user } = useSuperMapAccount()
  const userRef = useRef(user)
  const budgetRef = useRef(null)
  const dropRef = useRef({ link: '', error: '', busy: false })
  const presentedRef = useRef(false)
  const pushRef = useRef(null)

  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])

  useEffect(() => {
    userRef.current = user
  }, [user])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    if (!user?.uid) {
      budgetRef.current = null
      pushRef.current?.()
      return undefined
    }
    return subscribeStorageBudget(user, (snapshot) => {
      budgetRef.current = snapshot
      pushRef.current?.()
    })
  }, [user])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let listener = null

    const push = () => {
      if (!alive) return
      const secureDrop = dropPayload(userRef.current, budgetRef.current, dropRef.current)
      if (!presentedRef.current) {
        presentedRef.current = true
        GoodPhone.presentTools({
          tools: plainTools(),
          sections: plainSections(),
          secureDrop,
        }).catch(() => {})
      } else {
        GoodPhone.updateTools({ secureDrop }).catch(() => {})
      }
    }
    pushRef.current = push

    const handleAction = (action) => {
      if (!alive || !action) return
      if (action.type === 'close') {
        navigateRef.current(-1)
        return
      }
      if (action.type === 'forensics') {
        navigateRef.current('/forensics')
        return
      }
      if (action.type === 'secureDropClear') {
        dropRef.current = { link: '', error: '', busy: false }
        push()
        return
      }
      if (action.type === 'secureDrop') {
        if (dropRef.current.busy) return
        const currentUser = userRef.current
        if (!currentUser?.uid) {
          dropRef.current = { link: '', error: 'Sign in to create a secure drop.', busy: false }
          push()
          return
        }
        let file
        try {
          file = fileFromBase64(action.dataBase64, action.name || 'Secure drop.bin', action.mime || 'application/octet-stream')
        } catch {
          dropRef.current = { link: '', error: 'That file could not be read.', busy: false }
          push()
          return
        }
        const allowedExpiry = [60 * 60 * 1000, 24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000]
        const expiresInMs = allowedExpiry.includes(Number(action.expiresInMs)) ? Number(action.expiresInMs) : allowedExpiry[1]
        dropRef.current = { link: '', error: '', busy: true }
        push()
        createSecureDrop({ user: currentUser, file, expiresInMs }).then((result) => {
          if (!alive) return
          if (result?.ok) dropRef.current = { link: result.url, error: '', busy: false }
          else dropRef.current = { link: '', error: result?.error || 'Could not make the secure drop.', busy: false }
          push()
        }).catch(() => {
          if (!alive) return
          dropRef.current = { link: '', error: 'Could not make the secure drop.', busy: false }
          push()
        })
      }
    }

    GoodPhone.addListener('toolsAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push()

    return () => {
      alive = false
      presentedRef.current = false
      pushRef.current = null
      if (listener) listener.remove()
      GoodPhone.dismissTools().catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (!isNativeApp() || !presentedRef.current) return
    pushRef.current?.()
  }, [user?.uid])

  return null
}
