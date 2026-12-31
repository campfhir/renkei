import { addedAuthorities, extraAuthorities } from './browser-trust';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A throwaway chain made with openssl: a root, an intermediate it signed,
// and a server certificate for localhost.
const ROOT = `-----BEGIN CERTIFICATE-----
MIIDGTCCAgGgAwIBAgIUF5UtQM1q9yRe+QQE2dzmda19azowDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJVGVzdCBSb290MB4XDTI2MTIzMDIwMzI0M1oXDTI3MDEy
OTIwMzI0M1owFDESMBAGA1UEAwwJVGVzdCBSb290MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAvW3s/YnKOKlitRxd07POzQM2/cD0wPwYwqKbV7noqENA
mncmvr/RHCyYWfCAKeFkAgM+KI+cwLiAbc60Nr9lDRU2cMhUoTNq5sPDf7Nt8IMq
jr0XodBDeSgsQS5WXFHbFj5jk8J3vOnxhBVv4mZwd3xWgEX1yTNfYezC9cAoj54+
Cwc3NnVjyU0viHekCtG0LRb0u5gtclbu7AXmAjng2R9QZgFYy0dZVwADOcQSPHzY
YU3jG7xa+YBaqJz7CE1aqLq6QZ8Q4m60YCAvZSfO0A5PC+d0Gq0nsfH+NiAreeUW
hgigOOABk6K8YK3kJJEWaIYO6h884rv6Nk1P6KOj5wIDAQABo2MwYTAdBgNVHQ4E
FgQUiVPpQVdW8y49iSor45GrkjyV/P0wHwYDVR0jBBgwFoAUiVPpQVdW8y49iSor
45GrkjyV/P0wDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwDQYJKoZI
hvcNAQELBQADggEBAI6DAwgCQAWkfOQv6M8XPhJlsSq5w0L1+zAiNP2lAZOGCyEC
7twvw+VZVXWEA2g2g5Cpt/0DPE9AYzsuId0LbDXGAVCb6gbR/zd2ODkU07OIk910
wF7NuCxyEb6dbav5p6/oo/56ZT9vbqFl+mzejosmlhmetNOhJ+3QFSgBf2stMGm4
JCkcG8WLq2t/KYIv0xaBHpEdNpswBHHUiYO8Fi+ool3mhPR3Pkj0sK1Jjgfz5O0m
L26jg9PsdCBn8ELe1pA6141Wqi7R+dOgBIJe8v3+kK/0ArtR2P5rams47vtXW1cD
6LofIgIyGvbPFOEnjJGpAtHfZp6ggss2eoq7lfA=
-----END CERTIFICATE-----`;
const INTERMEDIATE = `-----BEGIN CERTIFICATE-----
MIIDITCCAgmgAwIBAgIUE7g4PyeTJDsgN7UeQkmAcsBRvHIwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJVGVzdCBSb290MB4XDTI2MTIzMDIwMzI0M1oXDTI3MDEy
OTIwMzI0M1owHDEaMBgGA1UEAwwRVGVzdCBJbnRlcm1lZGlhdGUwggEiMA0GCSqG
SIb3DQEBAQUAA4IBDwAwggEKAoIBAQDHjlDn8Y4zt3v8XxxPtYPfPDJeApHC9YTT
YRCVcKRT+ypgIjv1Fnj4xrwf95ciSXP7tBcOTfytEZOaVM7zSDQ/ZiHVRGd86pWv
uCy+qYmqWbMKBHbIxtVrTb/ECW3O5Zv0qj4zPYsea9DJ35asGuH+5DLYDQCA5lhu
A0kYm42HzH4oR5a993tCsSsLMQ6JYdxR0yvei6UXbIOEHhp9LIjaKWCdvfQTcI/U
Zm3PGDK4nt46T7Capm1Kh6xEfYUU1s7/iBFwkKXnWDZBsz7xGexVNbRtd9o+71G9
IdfOlyoOcI7nsnay/8tbdVmuDRQNGHOB0jPevJR+vVpq+MkkYzFNAgMBAAGjYzBh
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMB0GA1UdDgQWBBQvwUVS
Mw86blQtELWwzU66zJs+RDAfBgNVHSMEGDAWgBSJU+lBV1bzLj2JKivjkauSPJX8
/TANBgkqhkiG9w0BAQsFAAOCAQEAhD4FAQuy+e8EXGf7vSmYIH8hFnaYW3o+I8K8
geuKKOEoS6vvGiaBKjhIES417ALSRZmvpoERJ7LshF4FPDJ2EDKzqarWG4RKmLqm
bkgFcFyvBCHuFfJ5G2HOisIlP9G4ZuhUoXcZHhO4ViQhB690td7S0VvOz5dX8yAD
IRTY++QT7ynUcZUl2AlmZFZeoh3Ua1hQzOWTXyw2nVb/RFrPuWWjcMBqMgKZ3TYY
LtqiELzz27QN6Vk+njN6aCNoyb3Dw+7PooPeFdcUFdcjL82ZfbQwAWvBfAJBaJN0
RbW+j+V9z25rw7wqdLl8Eudz5MpbKutZ2xrRh8Cd3c/leOnF8Q==
-----END CERTIFICATE-----`;
const SERVER = `-----BEGIN CERTIFICATE-----
MIIDKzCCAhOgAwIBAgIUMOeZhgY1SIBBO+aA31hgtTO7HHEwDQYJKoZIhvcNAQEL
BQAwHDEaMBgGA1UEAwwRVGVzdCBJbnRlcm1lZGlhdGUwHhcNMjYxMjMwMjAzMjQ0
WhcNMjcwMTI5MjAzMjQ0WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqG
SIb3DQEBAQUAA4IBDwAwggEKAoIBAQDPRUaD2Ok2g5KD7CsEOUej/Hue5grYKv9j
EtFJh5WtU8TcZ8zhnSLuH5HpKirM287scYEapkEOwFLdFA8MGDjpb+O9y6Zs2EEV
6MkFn6upvuOvEIYqHR7km4o7KqIoJzb6G0VmyzL47IuBkNM/WwdJGjUE6VC6NDWI
51RCHr6l/JG0z1E7/Jy+eguKwodYlXT5s3Fa3mpaZHmXnMuiJzfzJSf3ExpO0Gz8
DQQtO+Y/TBsVLi8O7JYaeFFWleaHAgkmoHUcNDQnb9Z3JsMy8qcwlAqq68P48+Vn
t93qhmoFvo9P0Beyujj06BJKNaY5NK2M2zFBHZWUvAixUsBALbFjAgMBAAGjbTBr
MBQGA1UdEQQNMAuCCWxvY2FsaG9zdDATBgNVHSUEDDAKBggrBgEFBQcDATAdBgNV
HQ4EFgQUaeRNRtsYZIxONGQDmFwWHVzpjIYwHwYDVR0jBBgwFoAUL8FFUjMPOm5U
LRC1sM1OusybPkQwDQYJKoZIhvcNAQELBQADggEBAKMUvBA7B5pEWvt9vhfEv+oh
afGgvyt9bqlhiEdYAN4MG5snLfDT1UN6r20DohunTJaBRaFnhD7XNN2Rpef+eDtj
oIB3k5K3PSvYl/A79FsZ2HZtbZ/8n+/0w6r70qlMb2KjSGpEbryTJPsUouBhR1tG
Mw3wPCAJL+XGSo/vrlQ76ZKfS2zr0dWDxf/DFTlTwKVfDP869HOUUfvfkr4UQpBe
CLl3Zi5DkeY92MXE/ECTh1q6TXRPEwflDRu9AgQhtudpn74hY3YYX05LsOs921es
jQJouelAiRa7QDBwcp1sNV87q/ENscMU8xE9rFf5tLujseuzcJ5GMU6KdIKBb6Y=
-----END CERTIFICATE-----`;

describe('addedAuthorities', () => {
  it('is what the bundle holds beyond what the distribution ships', () => {
    expect(addedAuthorities(`${ROOT}\n${INTERMEDIATE}\n`, [ROOT])).toEqual([INTERMEDIATE]);
  });

  it('knows a shipped certificate again whatever its line endings', () => {
    expect(addedAuthorities(ROOT.replace(/\n/g, '\r\n'), [`${ROOT}\n`])).toEqual([]);
  });

  it('adds one that is in the bundle twice only once', () => {
    expect(addedAuthorities(`${ROOT}\n${ROOT}\n`, [])).toEqual([ROOT]);
  });

  it('leaves out what is not a certificate authority', () => {
    expect(addedAuthorities(`${SERVER}\n${ROOT}\n`, [])).toEqual([ROOT]);
  });

  it('adds nothing where the bundle is only what was shipped', () => {
    expect(addedAuthorities(`${ROOT}\n${INTERMEDIATE}\n`, [INTERMEDIATE, ROOT])).toEqual([]);
  });
});

describe('extraAuthorities', () => {
  it('reads the file the operator names instead of looking', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'browser-trust-test-'));
    const file = path.join(dir, 'extra.pem');
    await writeFile(file, `${ROOT}\n`);
    expect(await extraAuthorities({ SANDBOX_BROWSER_EXTRA_CA_CERTS: file })).toEqual([ROOT]);
  });

  it('adds nothing when told none', async () => {
    expect(await extraAuthorities({ SANDBOX_BROWSER_EXTRA_CA_CERTS: 'none' })).toEqual([]);
  });
});
