import { Connection, PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { getWallets } from '@wallet-standard/core'

const showWalletsBtn = document.getElementById('show-wallets')
const walletListEl = document.getElementById('wallet-list')
const walletModalEl = document.getElementById('wallet-modal')
const userInfoEl = document.getElementById('user-info')
const userAddressEl = document.getElementById('user-address')
const userBalanceEl = document.getElementById('user-balance')
const sendFormEl = document.getElementById('send-sol-form')
const connectHintEl = document.getElementById('connect-hint')
const recipientInput = document.getElementById('recipient-address')
const amountInput = document.getElementById('amount')

const rpcConfigBtn = document.getElementById('rpc-config')

// RPC configuration (default: mainnet-beta public endpoint)
let rpcUrl = 'https://solana-mainnet.g.alchemy.com/v2/XXXXXXX'
let connection = new Connection(rpcUrl, 'confirmed')

let selectedWallet = null
let connectedPublicKey = null
let connectedAccount = null

showWalletsBtn.addEventListener('click', async () => {
  walletListEl.innerHTML = ''

  try {
    const discovered = getWallets().get()
    const wallets = (discovered || []).filter((w) =>
      w && w.features &&
      w.features['standard:connect'] &&
      (w.features['solana:signAndSendTransaction'] || w.features['solana:signTransaction'])
    )
    if (wallets.length === 0) {
      alert('No compatible Solana wallet found. Ensure your wallet supports Wallet Standard Solana signing.')
      return
    }

    wallets.forEach((wallet) => {
      const li = document.createElement('li')
      li.style.cursor = 'pointer'
      li.textContent = wallet.name || 'Wallet'
      li.addEventListener('click', () => onSelectWallet(wallet))
      walletListEl.appendChild(li)
    })
    walletModalEl.classList.add('open')
  } catch (err) {
    console.error(err)
    alert('Error while discovering wallets')
  }
})

if (rpcConfigBtn) {
  rpcConfigBtn.addEventListener('click', () => {
    const next = prompt('RPC URL', rpcUrl)
    if (!next) return
    rpcUrl = next.trim()
    connection = new Connection(rpcUrl, 'confirmed')
    alert('RPC updated. Try connecting again.')
  })
}

async function onSelectWallet(wallet) {
  selectedWallet = wallet

  try {
    const { accounts } = await wallet.features['standard:connect'].connect()
    if (!accounts || accounts.length === 0) {
      alert('No account returned by the wallet.')
      return
    }

    const account = accounts[0]
    const pubkeyBytes = account.publicKey || account.address || account.addressBytes
    const publicKey = new PublicKey(pubkeyBytes)
    connectedPublicKey = publicKey
    connectedAccount = account

    userAddressEl.textContent = publicKey.toBase58()
    const balanceLamports = await connection.getBalance(publicKey)
    userBalanceEl.textContent = (balanceLamports / LAMPORTS_PER_SOL).toFixed(6)

    userInfoEl.style.display = 'block'
    sendFormEl.style.display = 'grid'
    if (connectHintEl) connectHintEl.style.display = 'none'
    // Close modal after successful connection
    walletModalEl.classList.remove('open')
  } catch (err) {
    console.error('Wallet connect error:', err)
    const message = (err && (err.message || err.toString())) || 'Failed to connect to the wallet'
    alert(message)
  }
}

sendFormEl.addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!selectedWallet || !connectedPublicKey) {
    alert('Connect a wallet first.')
    return
  }


  let signature

  // To Address
  const recipient = recipientInput.value.trim()
  const toPublicKey = new PublicKey(recipient)
  if (toPublicKey.equals(connectedPublicKey)) {
    alert('Recipient cannot be the same as sender.')
    return
  }

  // Amount
  const amountSol = parseFloat(amountInput.value)
  const amountLamports = Math.round(amountSol * LAMPORTS_PER_SOL)
  const minAmountInLamports = Math.max(await connection.getMinimumBalanceForRentExemption(0), amountLamports);
  if (!recipient || !isFinite(amountSol) || amountSol <= 0) {
    alert('Enter a valid address and positive amount.')
    return
  }

  // Block Hash
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('finalized')

  try {
    // Versioned v0 transaction (preferred)
    const msgV0 = new TransactionMessage({
      payerKey: connectedPublicKey,
      recentBlockhash: blockhash,
      instructions: [
        SystemProgram.transfer({
          fromPubkey: connectedPublicKey,
          toPubkey: toPublicKey,
          lamports: minAmountInLamports
        })
      ]
    }).compileToV0Message()
    const v0tx = new VersionedTransaction(msgV0)
    const v0Bytes = v0tx.serialize()
    try {
      if (selectedWallet.features['solana:signAndSendTransaction']) {
        // Prefer signAndSend with versioned tx
        const { signature: sig } = await selectedWallet.features['solana:signAndSendTransaction'].signAndSendTransaction({
          transaction: v0Bytes,
          chain: 'solana:mainnet',
          account: connectedAccount
        })

        signature = sig
      } else {
        // signTransaction, then we submit
        const result = await selectedWallet.features['solana:signTransaction'].signTransaction({
          transaction: v0Bytes,
          chain: 'solana:mainnet',
          account: connectedAccount
        })
        const signed = result.signedTransaction
        const raw = typeof signed?.serialize === 'function' ? signed.serialize() : signed
        signature = await connection.sendRawTransaction(raw, { skipPreflight: false })
      }
    } catch (walletErr) {
      if (walletErr.message === "User rejected the request.") return;

      // Fallback to legacy if wallet rejects versioned
      console.warn('Versioned transaction failed, retrying with legacy:', walletErr)

      // Legacy transaction (fallback)
      const legacyTx = new Transaction({ feePayer: connectedPublicKey, recentBlockhash: blockhash }).add(
        SystemProgram.transfer({
          fromPubkey: connectedPublicKey,
          toPubkey: toPublicKey,
          lamports: minAmountInLamports
        })
      )
      const legacyBytes = legacyTx.serialize({ requireAllSignatures: false, verifySignatures: false })

      if (selectedWallet.features['solana:signAndSendTransaction']) {
        const { signature: sig } = await selectedWallet.features['solana:signAndSendTransaction'].signAndSendTransaction({
          transaction: legacyBytes,
          chain: 'solana:mainnet',
          account: connectedAccount
        })
        signature = sig
      } else {
        const result = await selectedWallet.features['solana:signTransaction'].signTransaction({
          transaction: legacyBytes,
          chain: 'solana:mainnet',
          account: connectedAccount
        })
        const signed = result.signedTransaction
        const raw = typeof signed?.serialize === 'function' ? signed.serialize() : signed
        signature = await connection.sendRawTransaction(raw, { skipPreflight: false })
      }
    }

    await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed').catch((e) => {
      console.warn('Confirm error:', e)
    })
    alert(`Transaction sent: ${signature}`)

    const newBalance = await connection.getBalance(connectedPublicKey)
    userBalanceEl.textContent = (newBalance / LAMPORTS_PER_SOL).toFixed(6)
  } catch (err) {
    console.error(err)
    alert('Error while sending SOL')
  }
})
