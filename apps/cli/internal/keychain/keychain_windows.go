package keychain

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

// The Windows Credential Manager, through the system's own advapi32: a
// generic credential per server, kept for this user on this machine.

var (
	advapi32    = syscall.NewLazyDLL("advapi32.dll")
	credWrite   = advapi32.NewProc("CredWriteW")
	credRead    = advapi32.NewProc("CredReadW")
	credDelete  = advapi32.NewProc("CredDeleteW")
	credFree    = advapi32.NewProc("CredFree")
	errNotFound = syscall.Errno(1168) // ERROR_NOT_FOUND
)

const (
	credTypeGeneric         = 1
	credPersistLocalMachine = 2
)

// credential is Win32's CREDENTIALW.
type credential struct {
	Flags              uint32
	Type               uint32
	TargetName         *uint16
	Comment            *uint16
	LastWritten        syscall.Filetime
	CredentialBlobSize uint32
	CredentialBlob     *byte
	Persist            uint32
	AttributeCount     uint32
	Attributes         uintptr
	TargetAlias        *uint16
	UserName           *uint16
}

func target(server string) (*uint16, error) {
	return syscall.UTF16PtrFromString(service + ":" + server)
}

func failed(err error) error {
	if errors.Is(err, errNotFound) {
		return ErrNotFound
	}
	return fmt.Errorf("the credential manager refused: %w", err)
}

func set(server, secret string) error {
	name, err := target(server)
	if err != nil {
		return err
	}
	user, _ := syscall.UTF16PtrFromString(server)
	blob := []byte(secret)
	entry := credential{
		Type: credTypeGeneric, TargetName: name, UserName: user,
		CredentialBlobSize: uint32(len(blob)), CredentialBlob: &blob[0],
		Persist: credPersistLocalMachine,
	}
	if ok, _, err := credWrite.Call(uintptr(unsafe.Pointer(&entry)), 0); ok == 0 {
		return failed(err)
	}
	return nil
}

func get(server string) (string, error) {
	name, err := target(server)
	if err != nil {
		return "", err
	}
	var entry *credential
	ok, _, err := credRead.Call(uintptr(unsafe.Pointer(name)), credTypeGeneric, 0, uintptr(unsafe.Pointer(&entry)))
	if ok == 0 {
		return "", failed(err)
	}
	defer credFree.Call(uintptr(unsafe.Pointer(entry)))
	return string(unsafe.Slice(entry.CredentialBlob, entry.CredentialBlobSize)), nil
}

func remove(server string) error {
	name, err := target(server)
	if err != nil {
		return err
	}
	if ok, _, err := credDelete.Call(uintptr(unsafe.Pointer(name)), credTypeGeneric, 0); ok == 0 {
		return failed(err)
	}
	return nil
}
