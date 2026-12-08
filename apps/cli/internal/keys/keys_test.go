package keys

import (
	"bytes"
	"encoding/base64"
	"testing"
)

// What the web app's own code (packages/crypto) wrote for this pair: a
// sealed box, the pair's code, and a signed instance list.
const (
	theirPublic  = "TVIB4wloxp2/r32AfMzE0ZfeKesxuiBbFwr/SqvqLB4="
	theirPrivate = "kLs0jig8qHSM1rMfgV3Cf5h85K0uxhSFA4VxrKYBiUs="
	theirSealed  = "sbox1:dEYDUwkwTPP0lu20liN1c/q02kIuXIrHQiXADdRWBCo=:v1.FNUSKRSJ3jR+WeEG.UgZNycY1tdRiA5uzLGUwLA==.PJy00vBwJiN1o7vzBQaGa2xyBRIFPcdvJFx8eXDucSVc09qD0p3A6wBcaD0="
	theirCode    = "OBP6E-4K7VG"
	theirSigner  = "0UkhtENfZzjLM3Qy7nL9OQpkNzxh2RPNKFe1xqcKeN4="
	theirSig     = "i+h+f9noFz0i55gL6K/dq5UsDEXw6VKa//qMFyHyaujCSokZKw/5jLOa0743EbJu8hk1dBv5Q1y+h67Jm/gqBA=="
	theirPlain   = "0123456789abcdef0123456789abcdef"
)

func raw(t *testing.T, text string) []byte {
	t.Helper()
	bytes, err := base64.StdEncoding.DecodeString(text)
	if err != nil {
		t.Fatal(err)
	}
	return bytes
}

func theirPair(t *testing.T) KeyPair {
	return KeyPair{Public: raw(t, theirPublic), Private: raw(t, theirPrivate)}
}

func TestOpensWhatTheWebAppSealed(t *testing.T) {
	opened, err := Open(theirPair(t), theirSealed)
	if err != nil || string(opened) != theirPlain {
		t.Fatalf("opened %q, %v", opened, err)
	}
}

func TestSealedBytesOpenOnlyForTheirKey(t *testing.T) {
	pair, err := GenerateKeyPair()
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := Seal(pair.Public, []byte("a user key"))
	if err != nil {
		t.Fatal(err)
	}
	if opened, err := Open(pair, sealed); err != nil || !bytes.Equal(opened, []byte("a user key")) {
		t.Fatalf("opened %q, %v", opened, err)
	}
	if _, err := Open(theirPair(t), sealed); err == nil {
		t.Fatal("another key opened the box")
	}
	if _, err := Open(pair, "sbox1:nonsense"); err == nil {
		t.Fatal("nonsense opened")
	}
}

func TestAKeyHasTheCodeTheSignInPageShows(t *testing.T) {
	if code := Code(raw(t, theirPublic)); code != theirCode {
		t.Fatalf("code %s, want %s", code, theirCode)
	}
}

func TestASignedInstanceListIsVouchedForInAnyOrder(t *testing.T) {
	instances := []Instance{{ID: "a", PublicKey: "QUFB"}, {ID: "b", PublicKey: "QkJC"}}
	if !InstancesSigned(instances, theirSigner, theirSig) {
		t.Fatal("the signature was not accepted")
	}
	instances[0].PublicKey = "Q0ND"
	if InstancesSigned(instances, theirSigner, theirSig) {
		t.Fatal("a changed list was accepted")
	}
}
