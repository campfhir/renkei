// Package keys is the CLI's half of Renkei's key formats
// (packages/crypto in the web app's repository has the other): the sealed
// box a person's user key travels in, and the code a public key is known
// by on a screen. Byte for byte what the browser and the key service
// write, which keys_test.go holds it to.
//
//	secretbox   v1.<iv>.<tag>.<ciphertext>   AES-256-GCM, base64 parts
//	sealed box  sbox1:<ephemeral public key, base64>:<secretbox>
//
// The secretbox of a sealed box holds base64(plaintext) under
// HKDF-SHA256(X25519(ephemeral, recipient), no salt,
// info = "renkei/sealed-box/v1" ‖ ephemeral ‖ recipient).
package keys

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ed25519"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"errors"
	"sort"
	"strings"
)

const (
	sealedPrefix = "sbox1:"
	sealedInfo   = "renkei/sealed-box/v1"
	// instancesTag heads what the key service signs: the list of its
	// instances a key may be sealed to.
	instancesTag = "renkei/delegate-instances/v1"
)

var (
	b64          = base64.StdEncoding
	errMalformed = errors.New("that is not a sealed box")
)

// KeyPair is a raw X25519 pair, each half 32 bytes.
type KeyPair struct {
	Public  []byte
	Private []byte
}

func GenerateKeyPair() (KeyPair, error) {
	private, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return KeyPair{}, err
	}
	return KeyPair{Public: private.PublicKey().Bytes(), Private: private.Bytes()}, nil
}

// boxKey is the key a sealed box is under, from the two halves' shared
// secret.
func boxKey(private *ecdh.PrivateKey, public *ecdh.PublicKey, ephemeral, recipient []byte) ([]byte, error) {
	shared, err := private.ECDH(public)
	if err != nil {
		return nil, err
	}
	info := sealedInfo + string(ephemeral) + string(recipient)
	return hkdf.Key(sha256.New, shared, nil, info, 32)
}

func gcm(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// Seal seals bytes to a public key: only its private key opens them.
func Seal(recipient, plaintext []byte) (string, error) {
	public, err := ecdh.X25519().NewPublicKey(recipient)
	if err != nil {
		return "", err
	}
	ephemeral, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return "", err
	}
	ephemeralPublic := ephemeral.PublicKey().Bytes()
	key, err := boxKey(ephemeral, public, ephemeralPublic, recipient)
	if err != nil {
		return "", err
	}
	aead, err := gcm(key)
	if err != nil {
		return "", err
	}
	iv := make([]byte, aead.NonceSize())
	if _, err := rand.Read(iv); err != nil {
		return "", err
	}
	// Go appends the tag to the ciphertext; the format names them apart.
	sealed := aead.Seal(nil, iv, []byte(b64.EncodeToString(plaintext)), nil)
	body, tag := sealed[:len(sealed)-aead.Overhead()], sealed[len(sealed)-aead.Overhead():]
	box := strings.Join([]string{"v1", b64.EncodeToString(iv), b64.EncodeToString(tag), b64.EncodeToString(body)}, ".")
	return sealedPrefix + b64.EncodeToString(ephemeralPublic) + ":" + box, nil
}

// Open opens what was sealed to this pair.
func Open(recipient KeyPair, sealed string) ([]byte, error) {
	rest, found := strings.CutPrefix(sealed, sealedPrefix)
	ephemeralText, box, split := strings.Cut(rest, ":")
	parts := strings.Split(box, ".")
	if !found || !split || len(parts) != 4 || parts[0] != "v1" {
		return nil, errMalformed
	}
	ephemeral, err1 := b64.DecodeString(ephemeralText)
	iv, err2 := b64.DecodeString(parts[1])
	tag, err3 := b64.DecodeString(parts[2])
	body, err4 := b64.DecodeString(parts[3])
	if err := errors.Join(err1, err2, err3, err4); err != nil {
		return nil, errMalformed
	}
	private, err := ecdh.X25519().NewPrivateKey(recipient.Private)
	if err != nil {
		return nil, err
	}
	public, err := ecdh.X25519().NewPublicKey(ephemeral)
	if err != nil {
		return nil, errMalformed
	}
	key, err := boxKey(private, public, ephemeral, recipient.Public)
	if err != nil {
		return nil, err
	}
	aead, err := gcm(key)
	if err != nil {
		return nil, err
	}
	if len(iv) != aead.NonceSize() {
		return nil, errMalformed
	}
	opened, err := aead.Open(nil, iv, append(body, tag...), nil)
	if err != nil {
		return nil, errors.New("the sealed box was not sealed to this key")
	}
	return b64.DecodeString(string(opened))
}

// Code is what a public key is known by on a screen: the first ten base32
// characters of its SHA-256, in two fives. The sign-in page shows the same
// code for the key it was handed, so a person can see that the request
// they are accepting is the one their terminal made.
func Code(publicKey []byte) string {
	digest := sha256.Sum256(publicKey)
	chars := base32.StdEncoding.EncodeToString(digest[:])[:10]
	return chars[:5] + "-" + chars[5:]
}

// Instance is one instance of the key service: where a key is sealed to.
type Instance struct {
	ID        string `json:"id"`
	PublicKey string `json:"publicKey"`
}

// InstancesSigned says whether the service's signing key vouches for this
// list of instances: what lets a machine seal to an instance it has not
// seen before without asking the person.
func InstancesSigned(instances []Instance, signingKey, signature string) bool {
	key, err1 := b64.DecodeString(signingKey)
	sig, err2 := b64.DecodeString(signature)
	if err1 != nil || err2 != nil || len(key) != ed25519.PublicKeySize {
		return false
	}
	lines := make([]string, len(instances))
	for i, instance := range instances {
		lines[i] = instance.ID + ":" + instance.PublicKey
	}
	sort.Strings(lines)
	message := strings.Join(append([]string{instancesTag}, lines...), "\n")
	return ed25519.Verify(key, []byte(message), sig)
}
