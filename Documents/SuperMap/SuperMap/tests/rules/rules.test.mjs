/**
 * The security properties of firestore.rules, asserted against the emulator.
 *
 * Every case here is one of the holes the audit named, or the behaviour that has
 * to keep working for the board and the chat to stay usable. Run it with
 * `npm run test:rules` from Documents/SuperMap/SuperMap.
 */
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing'
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RULES = fs.readFileSync(path.resolve(HERE, '../../firestore.rules'), 'utf8')

let env
// One context and one Firestore instance per account, built on first use and
// reused: asking a context for a second instance re-connects the emulator, which
// the client refuses once the first operation has run.
const contexts = {}
const dbs = {}

function makeContext(name) {
  switch (name) {
    case 'attacker':
      return env.authenticatedContext('attacker-uid', { email: 'attacker@example.com', email_verified: true })
    case 'owner':
      return env.authenticatedContext('owner-uid', { email: 'owner@example.com', email_verified: true })
    case 'privateOwner':
      return env.authenticatedContext('private-uid', { email: 'private@example.com', email_verified: true })
    case 'hiddenOwner':
      return env.authenticatedContext('hidden-uid', { email: 'hidden@example.com', email_verified: true })
    case 'claimAdmin':
      return env.authenticatedContext('admin-uid', { admin: true, email: 'someone@example.com', email_verified: true })
    case 'emailFallbackAdmin':
      return env.authenticatedContext('fallback-uid', { email: 'lonnie034@gmail.com', email_verified: true })
    case 'unverifiedOwnerEmail':
      return env.authenticatedContext('fake-uid', { email: 'lonnie034@gmail.com', email_verified: false })
    case 'guest':
      return env.authenticatedContext('guest-uid', {
        firebase: { sign_in_provider: 'anonymous' },
        sign_in_provider: 'anonymous',
        email_verified: false,
      })
    case 'memberB':
      return env.authenticatedContext('b-uid', { email: 'b@example.com', email_verified: true })
    case 'anyone':
      return env.unauthenticatedContext()
    default:
      throw new Error(`unknown account ${name}`)
  }
}

function dbFor(name) {
  if (!dbs[name]) {
    if (!contexts[name]) contexts[name] = makeContext(name)
    dbs[name] = contexts[name].firestore()
  }
  return dbs[name]
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-supermap-rules',
    firestore: { rules: RULES },
  })
})

after(async () => {
  if (env) await env.cleanup()
})

beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await setDoc(doc(db, 'users/owner-uid'), {
      uid: 'owner-uid',
      displayName: 'Victim',
      handle: '@victim',
      discoverable: true,
      visibility: 'public',
      searchable: true,
      showPals: 'everyone',
    })
    await setDoc(doc(db, 'users/owner-uid/private/profile'), {
      email: 'victim@example.com',
      vaultLock: { digits: 4, hash: 'a'.repeat(64) },
    })
    await setDoc(doc(db, 'users/private-uid'), {
      uid: 'private-uid',
      displayName: 'Private',
      handle: '@private',
      discoverable: true,
      visibility: 'private',
      searchable: true,
      showPals: 'pals',
    })
    await setDoc(doc(db, 'users/hidden-uid'), {
      uid: 'hidden-uid',
      displayName: 'Hidden',
      handle: '@hidden',
      discoverable: false,
      visibility: 'public',
      searchable: false,
      showPals: 'nobody',
    })
    // Pal lists: owner-uid and private-uid are each other's pals, and
    // hidden-uid lists owner-uid while hiding the list from everyone.
    await setDoc(doc(db, 'users/private-uid/pals/owner-uid'), { at: 1 })
    await setDoc(doc(db, 'users/owner-uid/pals/private-uid'), { at: 1 })
    await setDoc(doc(db, 'users/hidden-uid/pals/owner-uid'), { at: 1 })
    // Profile content under each account: one public account, one private one.
    await setDoc(doc(db, 'users/owner-uid/profile_posts/pp-public'), {
      id: 'pp-public',
      ownerUid: 'owner-uid',
      authorUid: 'owner-uid',
      title: 'Public status',
      type: 'status',
      createdAtMs: 1,
    })
    await setDoc(doc(db, 'users/owner-uid/albums/al-public'), {
      id: 'al-public',
      ownerUid: 'owner-uid',
      title: 'Public album',
      visibility: 'public',
      createdAtMs: 1,
    })
    await setDoc(doc(db, 'users/private-uid/profile_posts/pp-1'), {
      id: 'pp-1',
      ownerUid: 'private-uid',
      authorUid: 'private-uid',
      title: 'Private status',
      type: 'status',
      createdAtMs: 1,
    })
    await setDoc(doc(db, 'users/private-uid/albums/al-1'), {
      id: 'al-1',
      ownerUid: 'private-uid',
      title: 'Private album',
      visibility: 'private',
      createdAtMs: 1,
    })
    await setDoc(doc(db, 'users/private-uid/albums/al-1/photos/ph-1'), {
      id: 'ph-1',
      albumId: 'al-1',
      ownerUid: 'private-uid',
      url: 'https://example.com/p.jpg',
      createdAtMs: 1,
    })
    await setDoc(doc(db, 'users/private-uid/comments/c-1'), {
      id: 'c-1',
      authorUid: 'owner-uid',
      authorName: 'Victim',
      body: 'Private wall comment',
      createdAtMs: 1,
    })
    // One pending request between attacker-uid and b-uid, so a pal link may be
    // written for that pair and nowhere else.
    await setDoc(doc(db, 'friend_requests/attacker-uid__b-uid'), {
      pair: 'attacker-uid__b-uid',
      fromUid: 'attacker-uid',
      toUid: 'b-uid',
      memberUids: ['attacker-uid', 'b-uid'],
      status: 'pending',
    })
    await setDoc(doc(db, 'boards/owner-board'), {
      name: 'Owner board',
      description: 'Mine.',
      emoji: '▤',
      createdBy: 'owner-uid',
      threadCount: 0,
    })
    await setDoc(doc(db, 'threads/owner-thread'), {
      boardId: 'owner-board',
      title: 'Owner thread',
      body: 'First post.',
      authorUid: 'owner-uid',
      replyCount: 0,
    })
    await setDoc(doc(db, 'bans/banned-uid'), { uid: 'banned-uid', active: true, reason: 'spam' })
    await setDoc(doc(db, 'reports/report-1'), { reporterUid: 'owner-uid', reason: 'broken', note: 'typo' })
    // Chats: a direct message with its two members, a group, a public room,
    // and the pair fixtures the typing and guest cases use.
    await setDoc(doc(db, 'conversations/attacker-uid__b-uid'), {
      kind: 'dm',
      memberUids: ['attacker-uid', 'b-uid'],
      members: {},
    })
    await setDoc(doc(db, 'conversations/attacker-uid__b-uid/messages/m-1'), {
      fromUid: 'attacker-uid',
      body: 'Hello',
    })
    await setDoc(doc(db, 'conversations/group_1'), {
      kind: 'group',
      name: 'Crew',
      memberUids: ['attacker-uid', 'b-uid'],
    })
    await setDoc(doc(db, 'conversations/room_1'), {
      kind: 'room',
      visibility: 'public',
      name: 'Lobby',
      memberUids: ['owner-uid'],
    })
    await setDoc(doc(db, 'conversations/a-uid__b-uid'), {
      kind: 'dm',
      memberUids: ['a-uid', 'b-uid'],
      members: {},
    })
    await setDoc(doc(db, 'conversations/b-uid__guest-uid'), {
      kind: 'dm',
      memberUids: ['b-uid', 'guest-uid'],
      members: {},
    })
    await setDoc(doc(db, 'secure_drops/drop-1'), { expiresAtMs: Date.now() + 60000 })
  })
})

test('the directory is readable, the private profile is not', async () => {
  const db = dbFor('attacker')
  const publicDoc = await assertSucceeds(getDoc(doc(db, 'users/owner-uid')))
  assert.equal(publicDoc.exists(), true)
  await assertFails(getDoc(doc(db, 'users/owner-uid/private/profile')))
})

test('nobody can park an email or a vault hash in the public document', async () => {
  const db = dbFor('owner')
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    vaultLock: { digits: 4, hash: 'b'.repeat(64) },
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    email: 'victim@example.com',
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    admin: true,
  }, { merge: true }))
  await assertSucceeds(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    displayName: 'Victim',
    bio: 'Analyst',
  }, { merge: true }))
})

test('the private profile belongs to its owner', async () => {
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'users/owner-uid/private/profile'), {
    vaultLock: null,
  }, { merge: true }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/owner-uid/private/profile'), {
    email: 'attacker@example.com',
  }, { merge: true }))
})

test('a stranger cannot edit another profile', async () => {
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/owner-uid'), {
    uid: 'owner-uid',
    displayName: 'Hijacked',
  }, { merge: true }))
})

test('a board cannot be renamed, adopted or deleted by a stranger', async () => {
  const db = dbFor('attacker')
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), { name: 'Hijacked' }))
  // Flipping createdBy used to work and made the delete rule pass.
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), { createdBy: 'attacker-uid' }))
  await assertFails(deleteDoc(doc(db, 'boards/owner-board')))
})

test('a new thread may only bump the board counters', async () => {
  const db = dbFor('attacker')
  // The client sends an increment, not a number: the rule has to see the result.
  await assertSucceeds(updateDoc(doc(db, 'boards/owner-board'), {
    threadCount: increment(1),
    lastPostAtMs: Date.now(),
    lastAuthorName: 'Attacker',
    lastAuthorUid: 'attacker-uid',
    lastEmoji: '◈',
    lastTitle: 'Hello',
  }))
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), {
    threadCount: 1,
    name: 'Renamed',
  }))
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), { threadCount: 99 }))
})

test('no board may claim to be a starter board', async () => {
  await assertFails(setDoc(doc(dbFor('attacker'), 'boards/general'), {
    name: 'General',
    description: 'Fake official board.',
    emoji: '📌',
    createdBy: 'starter',
    threadCount: 0,
  }))
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'boards/attacker-board'), {
    name: 'Mine',
    description: 'A board of my own.',
    emoji: '▤',
    createdBy: 'attacker-uid',
    threadCount: 0,
  }))
})

test('a thread title belongs to its author, a reply only bumps the counters', async () => {
  const db = dbFor('attacker')
  await assertFails(updateDoc(doc(db, 'threads/owner-thread'), { title: 'Hijacked' }))
  await assertFails(updateDoc(doc(db, 'threads/owner-thread'), { authorUid: 'attacker-uid' }))
  await assertFails(deleteDoc(doc(db, 'threads/owner-thread')))
  await assertSucceeds(updateDoc(doc(db, 'threads/owner-thread'), {
    replyCount: increment(1),
    lastPostAtMs: Date.now(),
    lastAuthorName: 'Attacker',
    lastAuthorUid: 'attacker-uid',
    lastEmoji: '◈',
  }))
  await assertSucceeds(updateDoc(doc(dbFor('owner'), 'threads/owner-thread'), {
    title: 'Edited by its author',
    sticky: true,
  }))
})

test('a ban row is the account it belongs to and an admin, never a list', async () => {
  await assertSucceeds(getDoc(doc(dbFor('attacker'), 'bans/attacker-uid')))
  await assertFails(getDoc(doc(dbFor('attacker'), 'bans/banned-uid')))
  await assertFails(getDocs(query(collection(dbFor('attacker'), 'bans'), limit(10))))
  await assertFails(setDoc(doc(dbFor('attacker'), 'bans/banned-uid'), { active: false }, { merge: true }))
  await assertSucceeds(getDocs(query(collection(dbFor('claimAdmin'), 'bans'), limit(10))))
})

test('a report can be filed by an account and is read by an admin', async () => {
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'reports/r-new'), {
    reporterUid: 'attacker-uid',
    reason: 'broken',
    note: 'The score looks off.',
  }))
  await assertFails(getDoc(doc(dbFor('attacker'), 'reports/report-1')))
  await assertFails(getDoc(doc(dbFor('unverifiedOwnerEmail'), 'reports/report-1')))
  await assertSucceeds(getDoc(doc(dbFor('claimAdmin'), 'reports/report-1')))
})

test('admin is the claim, with the verified email as the first-deploy fallback', async () => {
  const action = { type: 'setAdmin', targetUid: 'someone', status: 'pending' }
  await assertFails(setDoc(doc(dbFor('unverifiedOwnerEmail'), 'admin_actions/a-fake'), action))
  await assertFails(setDoc(doc(dbFor('attacker'), 'admin_actions/a-attacker'), action))
  await assertSucceeds(setDoc(doc(dbFor('claimAdmin'), 'admin_actions/a-claim'), action))
  await assertSucceeds(setDoc(doc(dbFor('emailFallbackAdmin'), 'admin_actions/a-fallback'), action))
})

test('a guest reads but cannot post on the public surfaces', async () => {
  const db = dbFor('guest')
  await assertSucceeds(getDocs(query(collection(db, 'boards'), limit(10))))
  await assertFails(setDoc(doc(db, 'boards/guest-board'), {
    name: 'Guest board',
    description: 'Should be refused.',
    emoji: '▤',
    createdBy: 'guest-uid',
    threadCount: 0,
  }))
  await assertFails(setDoc(doc(db, 'threads/th-guest'), {
    boardId: 'owner-board',
    title: 'Guest thread',
    body: 'Should be refused.',
    authorUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(db, 'posts/p-guest'), {
    threadId: 'owner-thread',
    body: 'Should be refused.',
    authorUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(db, 'users/guest-uid/profile_posts/pp-guest'), {
    ownerUid: 'guest-uid',
    title: 'Should be refused.',
    type: 'thought',
  }))
  await assertFails(setDoc(doc(db, 'reports/r-guest'), {
    reporterUid: 'guest-uid',
    reason: 'broken',
    note: 'Should be refused.',
  }))
})

test('a guest keeps the vault, the chat and the cases', async () => {
  const db = dbFor('guest')
  await assertSucceeds(setDoc(doc(db, 'saved_items/item-1'), {
    ownerUid: 'guest-uid',
    type: 'place',
    title: 'Saved place',
    createdAtMs: Date.now(),
  }))
  await assertSucceeds(setDoc(doc(db, 'conversations/b-uid__guest-uid'), {
    updatedAtMs: Date.now(),
  }, { merge: true }))
})

test('a typing row is written by its member only', async () => {
  const db = dbFor('memberB')
  await assertSucceeds(setDoc(doc(db, 'conversations/a-uid__b-uid/typing/b-uid'), { atMs: Date.now() }))
  await assertFails(setDoc(doc(db, 'conversations/a-uid__b-uid/typing/a-uid'), { atMs: Date.now() }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'conversations/a-uid__b-uid/typing/attacker-uid'), { atMs: Date.now() }))
})

test('a secure drop is a capability, never a listing', async () => {
  const db = dbFor('anyone')
  await assertSucceeds(getDoc(doc(db, 'secure_drops/drop-1')))
  await assertFails(getDocs(query(collection(db, 'secure_drops'), limit(10))))
})

test('the OpenOSINT queue belongs to its owner, and its answers are private', async () => {
  const request = {
    ownerUid: 'owner-uid',
    target: 'example.com',
    targetType: 'domain',
    provider: 'openosint',
    status: 'pending',
    createdAtMs: Date.now(),
  }
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'scan_requests/oo-own'), request))
  await assertSucceeds(setDoc(doc(dbFor('guest'), 'scan_requests/oo-guest'), {
    ...request,
    ownerUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'scan_requests/oo-foreign'), request))
  await assertFails(getDoc(doc(dbFor('attacker'), 'scan_requests/oo-own')))
  await assertSucceeds(getDoc(doc(dbFor('owner'), 'scan_requests/oo-own')))
  await assertFails(updateDoc(doc(dbFor('owner'), 'scan_requests/oo-own'), { status: 'done' }))
  // Only the worker can write results, and only their owner can read them.
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'enrichment/oo-own'), {
      ownerUid: 'owner-uid',
      provider: 'openosint',
      nodes: [{ title: 'ns1.example.net' }],
    })
  })
  await assertSucceeds(getDoc(doc(dbFor('owner'), 'enrichment/oo-own')))
  await assertFails(getDoc(doc(dbFor('attacker'), 'enrichment/oo-own')))
  await assertFails(setDoc(doc(dbFor('owner'), 'enrichment/oo-own'), { status: 'done' }))
})

test('the directory needs a sign-in', async () => {
  const db = dbFor('anyone')
  await assertFails(getDocs(query(collection(db, 'users'), limit(10))))
})

test('people search lists only searchable accounts, and a profile still opens by id', async () => {
  const db = dbFor('attacker')
  // The list rule needs the query to carry the searchable filter.
  await assertFails(getDocs(query(collection(db, 'users'), limit(10))))
  const listed = await assertSucceeds(getDocs(query(
    collection(db, 'users'),
    where('searchable', '==', true),
    limit(10),
  )))
  assert.deepEqual(listed.docs.map((row) => row.id).sort(), ['owner-uid', 'private-uid'])
  // A non-searchable account still opens by id; a signed-out visitor does not.
  await assertSucceeds(getDoc(doc(db, 'users/hidden-uid')))
  await assertFails(getDoc(doc(dbFor('anyone'), 'users/hidden-uid')))
  // An admin may list the whole directory without the filter.
  await assertSucceeds(getDocs(query(collection(dbFor('claimAdmin'), 'users'), limit(10))))
})

test('a social profile saves its own fields with limits', async () => {
  const db = dbFor('owner')
  await assertSucceeds(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    mood: 'listening to rain',
    headline: 'map nerd',
    aboutMe: 'I read feeds for fun.',
    interests: 'maps, radio',
    music: 'synth',
    profileTheme: 'matrix',
    topFriends: ['b-uid'],
    profileViews: 0,
    lastActiveMs: Date.now(),
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    aboutMe: 'x'.repeat(2001),
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    profileTheme: 'neon-hack',
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    topFriends: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm'],
  }, { merge: true }))
  // The pal list lives in the subcollection now, not as a field on the profile.
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    pals: ['b-uid'],
  }, { merge: true }))
})

test('a profile view increments by one, once per write', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users/owner-uid'), {
      uid: 'owner-uid',
      displayName: 'Victim',
      profileViews: 4,
    }, { merge: true })
  })
  await assertSucceeds(updateDoc(doc(dbFor('attacker'), 'users/owner-uid'), { profileViews: increment(1) }))
  await assertFails(updateDoc(doc(dbFor('attacker'), 'users/owner-uid'), { profileViews: 99 }))
  await assertSucceeds(updateDoc(doc(dbFor('guest'), 'users/owner-uid'), { profileViews: increment(1) }))
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'users/owner-uid'), {
    uid: 'owner-uid',
    profileViews: 0,
  }, { merge: true }))
})

test('a real account posts bulletins and comments; guests cannot', async () => {
  const bulletin = {
    id: 'b-1',
    authorUid: 'attacker-uid',
    authorName: 'Attacker',
    authorEmoji: '◈',
    title: 'Hello',
    body: 'A bulletin from a real account.',
    createdAtMs: Date.now(),
  }
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'bulletins/b-1'), bulletin))
  await assertFails(setDoc(doc(dbFor('guest'), 'bulletins/b-guest'), {
    ...bulletin,
    id: 'b-guest',
    authorUid: 'guest-uid',
  }))
  await assertFails(setDoc(doc(dbFor('owner'), 'bulletins/b-fake'), {
    ...bulletin,
    id: 'b-fake',
    authorUid: 'attacker-uid',
  }))
  await assertFails(deleteDoc(doc(dbFor('owner'), 'bulletins/b-1')))
  await assertSucceeds(setDoc(doc(dbFor('memberB'), 'bulletins/b-1/comments/c-1'), {
    id: 'c-1',
    bulletinId: 'b-1',
    authorUid: 'b-uid',
    authorName: 'B',
    body: 'Nice post.',
    createdAtMs: Date.now(),
  }))
  await assertFails(setDoc(doc(dbFor('guest'), 'bulletins/b-1/comments/c-2'), {
    id: 'c-2',
    bulletinId: 'b-1',
    authorUid: 'guest-uid',
    body: 'Guest comment.',
  }))
  await assertFails(deleteDoc(doc(dbFor('owner'), 'bulletins/b-1/comments/c-1')))
  await assertSucceeds(deleteDoc(doc(dbFor('memberB'), 'bulletins/b-1/comments/c-1')))
  await assertSucceeds(deleteDoc(doc(dbFor('attacker'), 'bulletins/b-1')))
})

test('albums and photos belong to their owners', async () => {
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'users/owner-uid/albums/a-1'), {
    id: 'a-1',
    ownerUid: 'owner-uid',
    title: 'Summer',
    visibility: 'public',
    createdAtMs: Date.now(),
  }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/owner-uid/albums/a-fake'), {
    id: 'a-fake',
    ownerUid: 'owner-uid',
    title: 'Not mine',
    visibility: 'public',
  }))
  await assertSucceeds(setDoc(doc(dbFor('owner'), 'users/owner-uid/albums/a-1/photos/p-1'), {
    id: 'p-1',
    albumId: 'a-1',
    ownerUid: 'owner-uid',
    url: 'https://example.com/photo.jpg',
  }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/owner-uid/albums/a-1/photos/p-2'), {
    id: 'p-2',
    albumId: 'a-1',
    ownerUid: 'owner-uid',
    url: 'https://example.com/fake.jpg',
  }))
  await assertFails(deleteDoc(doc(dbFor('attacker'), 'users/owner-uid/albums/a-1/photos/p-1')))
  await assertSucceeds(deleteDoc(doc(dbFor('owner'), 'users/owner-uid/albums/a-1/photos/p-1')))
  await assertFails(deleteDoc(doc(dbFor('attacker'), 'users/owner-uid/albums/a-1')))
  await assertSucceeds(deleteDoc(doc(dbFor('owner'), 'users/owner-uid/albums/a-1')))
})

test('a private profile opens its posts, albums and comments to its owner and pals alone', async () => {
  const privateOwnerDb = dbFor('privateOwner')
  const palDb = dbFor('owner')
  const attackerDb = dbFor('attacker')
  const guestDb = dbFor('guest')
  const adminDb = dbFor('claimAdmin')

  // The owner, a pal and an admin read the private posts, albums and comments.
  await assertSucceeds(getDoc(doc(privateOwnerDb, 'users/private-uid/profile_posts/pp-1')))
  await assertSucceeds(getDoc(doc(palDb, 'users/private-uid/profile_posts/pp-1')))
  await assertSucceeds(getDocs(collection(palDb, 'users/private-uid/profile_posts')))
  await assertSucceeds(getDoc(doc(palDb, 'users/private-uid/albums/al-1')))
  await assertSucceeds(getDocs(collection(palDb, 'users/private-uid/albums')))
  await assertSucceeds(getDoc(doc(palDb, 'users/private-uid/albums/al-1/photos/ph-1')))
  await assertSucceeds(getDoc(doc(palDb, 'users/private-uid/comments/c-1')))
  await assertSucceeds(getDoc(doc(adminDb, 'users/private-uid/profile_posts/pp-1')))
  await assertSucceeds(getDoc(doc(adminDb, 'users/private-uid/albums/al-1')))
  await assertSucceeds(getDoc(doc(adminDb, 'users/private-uid/comments/c-1')))

  // A signed-in stranger and a guest get nothing: no single get and no list.
  for (const db of [attackerDb, guestDb]) {
    await assertFails(getDoc(doc(db, 'users/private-uid/profile_posts/pp-1')))
    await assertFails(getDocs(collection(db, 'users/private-uid/profile_posts')))
    await assertFails(getDoc(doc(db, 'users/private-uid/albums/al-1')))
    await assertFails(getDocs(collection(db, 'users/private-uid/albums')))
    await assertFails(getDoc(doc(db, 'users/private-uid/albums/al-1/photos/ph-1')))
    await assertFails(getDoc(doc(db, 'users/private-uid/comments/c-1')))
    await assertFails(getDocs(collection(db, 'users/private-uid/comments')))
  }

  // A public profile's content stays open to any signed-in account.
  await assertSucceeds(getDoc(doc(attackerDb, 'users/owner-uid/profile_posts/pp-public')))
  await assertSucceeds(getDoc(doc(attackerDb, 'users/owner-uid/albums/al-public')))
  await assertSucceeds(getDoc(doc(guestDb, 'users/owner-uid/profile_posts/pp-public')))

  // Writes stay with the owner, and an album must state its visibility.
  await assertSucceeds(setDoc(doc(privateOwnerDb, 'users/private-uid/profile_posts/pp-new'), {
    ownerUid: 'private-uid',
    title: 'New status',
    type: 'status',
  }))
  await assertFails(setDoc(doc(attackerDb, 'users/private-uid/profile_posts/pp-fake'), {
    ownerUid: 'attacker-uid',
    title: 'Not mine',
    type: 'status',
  }))
  await assertFails(setDoc(doc(privateOwnerDb, 'users/private-uid/albums/al-no-vis'), {
    ownerUid: 'private-uid',
    title: 'No visibility',
  }))
  await assertSucceeds(setDoc(doc(privateOwnerDb, 'users/private-uid/albums/al-2'), {
    ownerUid: 'private-uid',
    title: 'New album',
    visibility: 'private',
  }))
  await assertSucceeds(setDoc(doc(privateOwnerDb, 'users/private-uid/albums/al-1/photos/ph-2'), {
    albumId: 'al-1',
    ownerUid: 'private-uid',
    url: 'https://example.com/new.jpg',
  }))
  await assertFails(setDoc(doc(attackerDb, 'users/private-uid/albums/al-1/photos/ph-3'), {
    albumId: 'al-1',
    ownerUid: 'attacker-uid',
    url: 'https://example.com/fake.jpg',
  }))
  // A pal may leave a wall comment on the private profile; a stranger cannot.
  await assertSucceeds(setDoc(doc(palDb, 'users/private-uid/comments/c-2'), {
    authorUid: 'owner-uid',
    body: 'Hello from a pal.',
  }))
  await assertFails(setDoc(doc(attackerDb, 'users/private-uid/comments/c-3'), {
    authorUid: 'attacker-uid',
    body: 'Hello from a stranger.',
  }))
  await assertFails(setDoc(doc(guestDb, 'users/owner-uid/comments/c-4'), {
    authorUid: 'guest-uid',
    body: 'Guest comment.',
  }))
})

test('the public album shelf lists only albums marked public', async () => {
  const db = dbFor('attacker')
  const listed = await assertSucceeds(getDocs(query(
    collectionGroup(db, 'albums'),
    where('visibility', '==', 'public'),
  )))
  const ids = listed.docs.map((row) => row.id)
  assert.ok(ids.includes('al-public'))
  assert.ok(!ids.includes('al-1'))
  // A collection-group query must carry the visibility filter.
  await assertFails(getDocs(collectionGroup(db, 'albums')))
  // The moderation panel's recent-posts list reads across accounts as admin only.
  await assertFails(getDocs(collectionGroup(db, 'profile_posts')))
  await assertSucceeds(getDocs(collectionGroup(dbFor('claimAdmin'), 'profile_posts')))
})

test('the pal list follows showPals, and a pal link needs a request', async () => {
  // showPals 'everyone': any signed-in account may read the list.
  await assertSucceeds(getDoc(doc(dbFor('attacker'), 'users/owner-uid/pals/private-uid')))
  await assertSucceeds(getDocs(collection(dbFor('attacker'), 'users/owner-uid/pals')))
  // showPals 'pals': a pal and the owner read it, a stranger does not.
  await assertSucceeds(getDoc(doc(dbFor('owner'), 'users/private-uid/pals/owner-uid')))
  await assertSucceeds(getDoc(doc(dbFor('privateOwner'), 'users/private-uid/pals/owner-uid')))
  await assertFails(getDoc(doc(dbFor('attacker'), 'users/private-uid/pals/owner-uid')))
  await assertFails(getDocs(collection(dbFor('attacker'), 'users/private-uid/pals')))
  // showPals 'nobody': even a pal cannot read it; the owner and admin can.
  await assertSucceeds(getDoc(doc(dbFor('hiddenOwner'), 'users/hidden-uid/pals/owner-uid')))
  await assertSucceeds(getDoc(doc(dbFor('claimAdmin'), 'users/hidden-uid/pals/owner-uid')))
  await assertFails(getDoc(doc(dbFor('owner'), 'users/hidden-uid/pals/owner-uid')))
  await assertFails(getDoc(doc(dbFor('anyone'), 'users/owner-uid/pals/private-uid')))

  // A pal link is written only with a request behind it, and by one of the two.
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'users/b-uid/pals/attacker-uid'), { at: 1 }))
  await assertFails(updateDoc(doc(dbFor('attacker'), 'users/b-uid/pals/attacker-uid'), { at: 2 }))
  await assertFails(deleteDoc(doc(dbFor('owner'), 'users/b-uid/pals/attacker-uid')))
  await assertSucceeds(deleteDoc(doc(dbFor('attacker'), 'users/b-uid/pals/attacker-uid')))
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'users/attacker-uid/pals/b-uid'), { at: 1 }))
  await assertSucceeds(deleteDoc(doc(dbFor('memberB'), 'users/attacker-uid/pals/b-uid')))
  // No request between hidden-uid and attacker-uid: no pal link either way.
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/hidden-uid/pals/attacker-uid'), { at: 1 }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/attacker-uid/pals/hidden-uid'), { at: 1 }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/attacker-uid/pals/attacker-uid'), { at: 1 }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/attacker-uid/pals/b-uid'), { at: 'today' }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'users/attacker-uid/pals/b-uid'), { at: 1, note: 'extra' }))
})

test('a DM keeps its two members, and a room only takes joiners', async () => {
  const attackerDb = dbFor('attacker')
  const memberDb = dbFor('memberB')
  const ownerDb = dbFor('owner')

  // Create: a DM takes its sorted pair as its id, two members, no visibility.
  await assertSucceeds(setDoc(doc(attackerDb, 'conversations/attacker-uid__owner-uid'), {
    kind: 'dm',
    memberUids: ['attacker-uid', 'owner-uid'],
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/attacker-uid__guest-uid'), {
    kind: 'dm',
    memberUids: ['attacker-uid', 'owner-uid'],
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid2'), {
    kind: 'dm',
    memberUids: ['attacker-uid', 'b-uid', 'owner-uid'],
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid3'), {
    kind: 'dm',
    memberUids: ['attacker-uid', 'b-uid'],
    visibility: 'public',
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/owner-uid__guest-uid'), {
    kind: 'dm',
    memberUids: ['owner-uid', 'guest-uid'],
  }))
  // A group needs a name and at least two members; a room must be public and
  // start with its creator alone.
  await assertFails(setDoc(doc(attackerDb, 'conversations/group_solo'), {
    kind: 'group',
    name: 'Solo',
    memberUids: ['attacker-uid'],
  }))
  await assertSucceeds(setDoc(doc(attackerDb, 'conversations/group_crew'), {
    kind: 'group',
    name: 'Crew',
    memberUids: ['attacker-uid', 'b-uid'],
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/room_closed'), {
    kind: 'room',
    visibility: 'private',
    name: 'Closed',
    memberUids: ['attacker-uid'],
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/room_two'), {
    kind: 'room',
    visibility: 'public',
    name: 'Two',
    memberUids: ['attacker-uid', 'b-uid'],
  }))
  await assertSucceeds(setDoc(doc(attackerDb, 'conversations/room_open'), {
    kind: 'room',
    visibility: 'public',
    name: 'Open',
    memberUids: ['attacker-uid'],
  }))

  // Updates: a DM member may move the message fields, nothing about who is in it.
  await assertSucceeds(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    lastBody: 'Hi there',
    updatedAtMs: Date.now(),
    unread: { 'attacker-uid': 1 },
  }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    memberUids: ['attacker-uid', 'b-uid', 'owner-uid'],
  }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), { kind: 'group' }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), { visibility: 'public' }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), { lastBody: 'x'.repeat(141) }))
  await assertFails(updateDoc(doc(ownerDb, 'conversations/attacker-uid__b-uid'), { lastBody: 'Not mine' }))
  // A DM message is for its two members alone.
  await assertSucceeds(getDoc(doc(memberDb, 'conversations/attacker-uid__b-uid/messages/m-1')))
  await assertFails(getDoc(doc(ownerDb, 'conversations/attacker-uid__b-uid/messages/m-1')))
  // A group member updates; a non-member does not; members and name stay put.
  await assertSucceeds(updateDoc(doc(attackerDb, 'conversations/group_1'), {
    lastBody: 'Hey',
    updatedAtMs: Date.now(),
  }))
  await assertFails(updateDoc(doc(ownerDb, 'conversations/group_1'), { lastBody: 'Not mine' }))
  await assertFails(updateDoc(doc(attackerDb, 'conversations/group_1'), {
    memberUids: ['attacker-uid', 'b-uid', 'owner-uid'],
  }))
  await assertFails(updateDoc(doc(attackerDb, 'conversations/group_1'), { name: 'Renamed' }))

  // A public room takes a joiner adding only themselves and their own rows.
  await assertFails(updateDoc(doc(attackerDb, 'conversations/room_1'), {
    memberUids: ['owner-uid', 'b-uid'],
  }))
  await assertFails(updateDoc(doc(attackerDb, 'conversations/room_1'), {
    memberUids: ['owner-uid', 'attacker-uid'],
    members: { 'attacker-uid': { displayName: 'Attacker' } },
    box: { 'attacker-uid': 'inbox' },
    unread: { 'attacker-uid': 0 },
    name: 'Renamed',
  }))
  await assertFails(updateDoc(doc(attackerDb, 'conversations/room_1'), {
    memberUids: ['owner-uid', 'attacker-uid'],
    members: { 'attacker-uid': { displayName: 'Attacker' } },
    box: { 'attacker-uid': 'inbox' },
    unread: { 'owner-uid': 5, 'attacker-uid': 0 },
  }))
  await assertSucceeds(updateDoc(doc(attackerDb, 'conversations/room_1'), {
    memberUids: ['owner-uid', 'attacker-uid'],
    members: { 'attacker-uid': { displayName: 'Attacker' } },
    box: { 'attacker-uid': 'inbox' },
    unread: { 'attacker-uid': 0 },
  }))
  await assertFails(updateDoc(doc(attackerDb, 'conversations/room_1'), {
    memberUids: ['owner-uid', 'attacker-uid', 'b-uid'],
  }))
  await assertFails(updateDoc(doc(attackerDb, 'conversations/room_1'), {
    kind: 'group',
    memberUids: ['owner-uid', 'attacker-uid'],
  }))
})

test('activity is written as its actor and never edited', async () => {
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'activity/act-1'), {
    id: 'act-1',
    actorUid: 'attacker-uid',
    actorName: 'Attacker',
    type: 'bulletin',
    text: 'posted a bulletin',
    createdAtMs: Date.now(),
  }))
  await assertFails(setDoc(doc(dbFor('guest'), 'activity/act-guest'), {
    id: 'act-guest',
    actorUid: 'guest-uid',
    type: 'bulletin',
    text: 'posted as a guest',
  }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'activity/act-2'), {
    id: 'act-2',
    actorUid: 'owner-uid',
    type: 'bulletin',
    text: 'forged actor',
  }))
  await assertFails(updateDoc(doc(dbFor('attacker'), 'activity/act-1'), { text: 'edited' }))
})

test('profile comments belong to their author and the profile owner', async () => {
  await assertSucceeds(setDoc(doc(dbFor('attacker'), 'users/owner-uid/comments/c-1'), {
    id: 'c-1',
    authorUid: 'attacker-uid',
    authorName: 'Attacker',
    body: 'Hello there.',
    createdAtMs: Date.now(),
  }))
  await assertFails(setDoc(doc(dbFor('guest'), 'users/owner-uid/comments/c-guest'), {
    id: 'c-guest',
    authorUid: 'guest-uid',
    body: 'Guest comment.',
  }))
  await assertFails(deleteDoc(doc(dbFor('memberB'), 'users/owner-uid/comments/c-1')))
  await assertSucceeds(deleteDoc(doc(dbFor('owner'), 'users/owner-uid/comments/c-1')))
})

test('a group member joins and leaves alone, and a guest cannot join', async () => {
  const db = dbFor('attacker')
  await assertSucceeds(updateDoc(doc(db, 'boards/owner-board'), {
    memberUids: ['attacker-uid'],
    memberCount: 1,
  }))
  await assertSucceeds(updateDoc(doc(db, 'boards/owner-board'), {
    memberUids: [],
    memberCount: 0,
  }))
  await assertFails(updateDoc(doc(db, 'boards/owner-board'), {
    memberUids: ['b-uid'],
    memberCount: 5,
  }))
  await assertFails(updateDoc(doc(dbFor('guest'), 'boards/owner-board'), {
    memberUids: ['guest-uid'],
    memberCount: 1,
  }))
})

test('profile photos record only their path and size', async () => {
  const db = dbFor('owner')
  await assertSucceeds(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    photoPath: 'profile_media/owner-uid/avatar/a-1.jpg',
    photoBytes: 120000,
  }, { merge: true }))
  await assertSucceeds(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    photoPath: null,
    photoBytes: null,
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    photoPath: 'x'.repeat(201),
  }, { merge: true }))
  await assertFails(setDoc(doc(db, 'users/owner-uid'), {
    uid: 'owner-uid',
    photoBytes: 'heavy',
  }, { merge: true }))
})

test('chat attachments may last 90 days, never longer', async () => {
  const db = dbFor('attacker')
  const day = 24 * 60 * 60 * 1000
  const media = {
    kind: 'image',
    url: 'https://example.com/photo.jpg',
    path: 'chat_media/group_1/photo.jpg',
    size: 1000,
  }
  await assertSucceeds(setDoc(doc(db, 'conversations/group_1/messages/m-90d'), {
    fromUid: 'attacker-uid',
    media,
    expiresAtMs: Date.now() + 90 * day - 60000,
  }))
  await assertFails(setDoc(doc(db, 'conversations/group_1/messages/m-91d'), {
    fromUid: 'attacker-uid',
    media: { ...media, path: 'chat_media/group_1/photo2.jpg' },
    expiresAtMs: Date.now() + 91 * day,
  }))
})

test('a secure drop carries its owner, a bounded life and a bounded size', async () => {
  const db = dbFor('attacker')
  const base = {
    ownerUid: 'attacker-uid',
    expiresAtMs: Date.now() + 60 * 60 * 1000,
    size: 1024,
    name: 'notes.pdf',
    createdAtMs: Date.now(),
  }
  await assertSucceeds(setDoc(doc(db, 'secure_drops/drop-valid'), base))
  await assertFails(setDoc(doc(db, 'secure_drops/drop-forged'), {
    ...base,
    ownerUid: 'owner-uid',
  }))
  await assertFails(setDoc(doc(db, 'secure_drops/drop-long'), {
    ...base,
    expiresAtMs: Date.now() + 8 * 24 * 60 * 60 * 1000,
  }))
  await assertFails(setDoc(doc(db, 'secure_drops/drop-past'), {
    ...base,
    expiresAtMs: Date.now() - 60000,
  }))
  await assertFails(setDoc(doc(db, 'secure_drops/drop-big'), {
    ...base,
    size: 5 * 1024 * 1024 + 65,
  }))
  await assertFails(setDoc(doc(db, 'secure_drops/drop-nameless'), {
    ...base,
    name: '',
  }))
  await assertFails(setDoc(doc(dbFor('anyone'), 'secure_drops/drop-guest'), {
    ...base,
    ownerUid: 'nobody',
  }))
})

test('storage budget documents are read by clients and written by the owner alone', async () => {
  const budget = {
    monthLimit: 2500,
    dayLimit: 80,
    storedBytesLimit: 3758096384,
    manualPause: false,
    auditPause: false,
    audit: { bytesStored: 0, objectCount: 0, checkedAtMs: Date.now(), pause: false },
    updatedAtMs: Date.now(),
  }
  await assertSucceeds(setDoc(doc(dbFor('emailFallbackAdmin'), 'config/storageBudget'), budget))
  await assertSucceeds(setDoc(doc(dbFor('emailFallbackAdmin'), 'config/storageBudget'), {
    manualPause: true,
    updatedAtMs: Date.now(),
  }, { merge: true }))
  await assertFails(setDoc(doc(dbFor('attacker'), 'config/storageBudget'), {
    manualPause: false,
  }, { merge: true }))
  await assertFails(setDoc(doc(dbFor('unverifiedOwnerEmail'), 'config/storageBudget'), {
    manualPause: false,
  }, { merge: true }))
  await assertFails(setDoc(doc(dbFor('emailFallbackAdmin'), 'config/storageBudget'), {
    manualPause: false,
    surpriseKey: 1,
  }, { merge: true }))
  await assertSucceeds(getDoc(doc(dbFor('guest'), 'config/storageBudget')))
  await assertFails(getDoc(doc(dbFor('anyone'), 'config/storageBudget')))
})

test('storage usage counters only move by one upload and bounded bytes', async () => {
  const usage = {
    month: '2026-12',
    uploads: 1,
    day: '2026-12-20',
    dayUploads: 1,
    storedBytes: 1000,
    updatedAtMs: Date.now(),
  }
  const db = dbFor('attacker')
  await assertFails(setDoc(doc(dbFor('anyone'), 'config/storageUsage'), usage))
  await assertSucceeds(setDoc(doc(db, 'config/storageUsage'), usage))
  await assertSucceeds(getDoc(doc(dbFor('guest'), 'config/storageUsage')))
  await assertSucceeds(updateDoc(doc(db, 'config/storageUsage'), {
    uploads: 2,
    dayUploads: 2,
    storedBytes: 2000,
    updatedAtMs: Date.now(),
  }))
  await assertFails(updateDoc(doc(db, 'config/storageUsage'), {
    uploads: 5,
    updatedAtMs: Date.now(),
  }))
  await assertFails(updateDoc(doc(db, 'config/storageUsage'), {
    storedBytes: 2000 + 5242945,
    updatedAtMs: Date.now(),
  }))
  await assertFails(updateDoc(doc(db, 'config/storageUsage'), {
    uploads: 3,
    updatedAtMs: Date.now(),
    extra: true,
  }))
  // A new month starts the upload count again.
  await assertSucceeds(updateDoc(doc(db, 'config/storageUsage'), {
    month: '2027-01',
    uploads: 1,
    dayUploads: 3,
    updatedAtMs: Date.now(),
  }))
})

test('pin and mute are per-account maps on the conversation', async () => {
  const memberDb = dbFor('memberB')
  const attackerDb = dbFor('attacker')
  // A member moves only their own row.
  await assertSucceeds(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    pinned: { 'b-uid': true },
  }))
  await assertSucceeds(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    muted: { 'b-uid': true },
  }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    pinned: { 'attacker-uid': true },
  }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    muted: { 'attacker-uid': true },
  }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    pinned: { 'b-uid': 'yes' },
  }))
  // Both rows may be set in one write, each account own key only.
  await assertSucceeds(updateDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid'), {
    pinned: { 'b-uid': true, 'attacker-uid': true },
  }))
  await assertFails(updateDoc(doc(memberDb, 'conversations/attacker-uid__b-uid'), {
    pinned: { 'b-uid': true, 'attacker-uid': false },
  }))
  // A non-member still cannot pin a chat they are not in.
  await assertFails(updateDoc(doc(dbFor('owner'), 'conversations/attacker-uid__b-uid'), {
    pinned: { 'owner-uid': true },
  }))
})

test('push device rows belong to their account and stay bounded', async () => {
  const attackerDb = dbFor('attacker')
  const row = {
    token: 'fcm-token-123',
    platform: 'web',
    enabled: true,
    createdAtMs: 1,
    updatedAtMs: 2,
  }
  await assertSucceeds(setDoc(doc(attackerDb, 'users/attacker-uid/devices/dev-1'), row))
  await assertFails(setDoc(doc(attackerDb, 'users/attacker-uid/devices/dev-2'), { ...row, extra: 'no' }))
  await assertFails(setDoc(doc(attackerDb, 'users/attacker-uid/devices/dev-3'), { ...row, platform: 'smart-fridge' }))
  await assertFails(setDoc(doc(attackerDb, 'users/attacker-uid/devices/dev-4'), { ...row, token: 'x'.repeat(4097) }))
  // Another account cannot read or write this one's devices.
  await assertFails(setDoc(doc(dbFor('owner'), 'users/attacker-uid/devices/dev-5'), row))
  await assertFails(getDoc(doc(dbFor('owner'), 'users/attacker-uid/devices/dev-1')))
  await assertSucceeds(updateDoc(doc(attackerDb, 'users/attacker-uid/devices/dev-1'), { updatedAtMs: 3 }))
  await assertSucceeds(deleteDoc(doc(attackerDb, 'users/attacker-uid/devices/dev-1')))
})

test('notifications are written by the actor for the recipient only', async () => {
  const attackerDb = dbFor('attacker')
  const memberDb = dbFor('memberB')
  const row = {
    recipientUid: 'b-uid',
    actorUid: 'attacker-uid',
    actorName: 'Attacker',
    actorEmoji: '◈',
    type: 'mention',
    text: 'mentioned you',
    targetId: 'post-1',
    targetType: 'bulletin',
    read: false,
    createdAtMs: 1,
  }
  await assertSucceeds(setDoc(doc(attackerDb, 'users/b-uid/notifications/n-1'), row))
  await assertFails(setDoc(doc(attackerDb, 'users/b-uid/notifications/n-2'), { ...row, text: 'x'.repeat(161) }))
  await assertFails(setDoc(doc(attackerDb, 'users/b-uid/notifications/n-3'), { ...row, type: 'spam' }))
  await assertFails(setDoc(doc(attackerDb, 'users/b-uid/notifications/n-4'), { ...row, recipientUid: 'attacker-uid' }))
  // No self-notifications, and nobody edits a notification but the recipient.
  await assertFails(setDoc(doc(attackerDb, 'users/attacker-uid/notifications/n-5'), { ...row, recipientUid: 'attacker-uid' }))
  await assertFails(updateDoc(doc(attackerDb, 'users/b-uid/notifications/n-1'), { read: true }))
  await assertSucceeds(updateDoc(doc(memberDb, 'users/b-uid/notifications/n-1'), { read: true }))
  await assertFails(updateDoc(doc(memberDb, 'users/b-uid/notifications/n-1'), { read: true, text: 'rewritten' }))
  await assertSucceeds(deleteDoc(doc(memberDb, 'users/b-uid/notifications/n-1')))
})

test('polls take a bounded post and one vote per account', async () => {
  const attackerDb = dbFor('attacker')
  const memberDb = dbFor('memberB')
  const poll = {
    authorUid: 'attacker-uid',
    question: 'Which map?',
    options: ['Community', 'OSINT'],
    votes: {},
    createdAtMs: 1000,
    expiresAtMs: 1000 + 24 * 60 * 60 * 1000,
  }
  await assertSucceeds(setDoc(doc(attackerDb, 'ppn_polls/p-1'), poll))
  await assertFails(setDoc(doc(attackerDb, 'ppn_polls/p-2'), { ...poll, options: ['Only one'] }))
  await assertFails(setDoc(doc(attackerDb, 'ppn_polls/p-3'), { ...poll, options: ['1', '2', '3', '4', '5'] }))
  await assertFails(setDoc(doc(attackerDb, 'ppn_polls/p-4'), { ...poll, expiresAtMs: 1000 + 40 * 24 * 60 * 60 * 1000 }))
  await assertFails(setDoc(doc(attackerDb, 'ppn_polls/p-5'), { ...poll, votes: { 'b-uid': 0 } }))
  await assertSucceeds(setDoc(doc(attackerDb, 'ppn_polls/p-6'), poll))
  // A vote moves only the voter's own entry; another field is the author's.
  await assertSucceeds(updateDoc(doc(memberDb, 'ppn_polls/p-6'), { votes: { 'b-uid': 1 } }))
  await assertFails(updateDoc(doc(memberDb, 'ppn_polls/p-6'), { votes: { 'attacker-uid': 1 } }))
  await assertFails(updateDoc(doc(memberDb, 'ppn_polls/p-6'), { question: 'Changed' }))
  await assertSucceeds(updateDoc(doc(attackerDb, 'ppn_polls/p-6'), { question: 'Which map now?' }))
  await assertFails(deleteDoc(doc(memberDb, 'ppn_polls/p-6')))
  await assertSucceeds(deleteDoc(doc(attackerDb, 'ppn_polls/p-6')))
})

test('events take bounded RSVPs and author edits', async () => {
  const attackerDb = dbFor('attacker')
  const memberDb = dbFor('memberB')
  const event = {
    authorUid: 'attacker-uid',
    title: 'Map night',
    description: 'Bring pins',
    place: 'Online',
    startAtMs: 10000,
    endAtMs: 20000,
    attendeeUids: ['attacker-uid'],
    createdAtMs: 1,
  }
  await assertSucceeds(setDoc(doc(attackerDb, 'ppn_events/e-1'), event))
  await assertFails(setDoc(doc(attackerDb, 'ppn_events/e-2'), { ...event, title: '' }))
  await assertFails(setDoc(doc(attackerDb, 'ppn_events/e-3'), { ...event, endAtMs: 5000 }))
  await assertFails(setDoc(doc(attackerDb, 'ppn_events/e-4'), { ...event, attendeeUids: ['b-uid'] }))
  await assertSucceeds(setDoc(doc(attackerDb, 'ppn_events/e-5'), event))
  // A member adds only themselves, then removes only themselves.
  await assertSucceeds(updateDoc(doc(memberDb, 'ppn_events/e-5'), { attendeeUids: ['attacker-uid', 'b-uid'] }))
  await assertFails(updateDoc(doc(memberDb, 'ppn_events/e-5'), { attendeeUids: ['attacker-uid', 'b-uid', 'owner-uid'] }))
  await assertSucceeds(updateDoc(doc(memberDb, 'ppn_events/e-5'), { attendeeUids: ['attacker-uid'] }))
  await assertFails(updateDoc(doc(memberDb, 'ppn_events/e-5'), { title: 'Renamed' }))
  await assertSucceeds(updateDoc(doc(attackerDb, 'ppn_events/e-5'), { title: 'Map night 2' }))
  await assertFails(deleteDoc(doc(memberDb, 'ppn_events/e-5')))
  await assertSucceeds(deleteDoc(doc(attackerDb, 'ppn_events/e-5')))
})

test('the E2EE profile key is public and the envelope stays bounded', async () => {
  const ownerDb = dbFor('owner')
  const attackerDb = dbFor('attacker')
  await assertSucceeds(updateDoc(doc(ownerDb, 'users/owner-uid'), {
    e2eePublicKey: { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' },
    e2eeKeyId: '0123456789abcdef',
  }))
  // A private key field or an oversized point never lands on the public profile.
  await assertFails(updateDoc(doc(ownerDb, 'users/owner-uid'), {
    e2eePublicKey: { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def', d: 'secret' },
  }))
  await assertFails(updateDoc(doc(ownerDb, 'users/owner-uid'), {
    e2eePublicKey: { kty: 'RSA', crv: 'P-256', x: 'abc', y: 'def' },
  }))
  const envelope = {
    v: 1,
    alg: 'P-256+HKDF-SHA256+A256GCM',
    iv: 'aXY=',
    ct: 'Y2lwaGVydGV4dA==',
    wraps: [{ to: 'b-uid', epk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }, salt: 'c2FsdA==', iv: 'aXY=', ct: 'd3JhcA==' }],
  }
  const message = {
    fromUid: 'attacker-uid',
    body: 'Encrypted message',
    e2ee: envelope,
    createdAtMs: 1,
  }
  await assertSucceeds(setDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid/messages/m-e2ee'), message))
  await assertFails(setDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid/messages/m-bad1'), {
    ...message,
    e2ee: { ...envelope, alg: 'ROT13' },
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid/messages/m-bad2'), {
    ...message,
    e2ee: { ...envelope, ct: 'x'.repeat(12001) },
  }))
  await assertFails(setDoc(doc(attackerDb, 'conversations/attacker-uid__b-uid/messages/m-bad3'), {
    ...message,
    e2ee: { ...envelope, wraps: Array.from({ length: 61 }, () => ({ to: 'b-uid' })) },
  }))
})
