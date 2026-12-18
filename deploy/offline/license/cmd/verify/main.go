// 私有化离线 License 静态验签二进制源码（Go 标准库零依赖，CGO_ENABLED=0 静态编译）。
// 公钥在构建期通过 -ldflags "-X main.embeddedPublicKeyPEM=..." 注入，离线验签不联网。
package main

import (
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"flag"
	"fmt"
	"net"
	"os"
	"runtime"
	"sort"
	"strings"
	"time"
)

var embeddedPublicKeyPEM string

type LicensePayload struct {
	Version        int      `json:"version"`
	TenantName     string   `json:"tenant_name"`
	MachineID      string   `json:"machine_id"`
	IssuedAt       string   `json:"issued_at"`
	ExpiresAt      string   `json:"expires_at"`
	MaxConcurrency int      `json:"max_concurrency"`
	Modules        []string `json:"modules"`
}

type Envelope struct {
	Payload   LicensePayload `json:"payload"`
	Signature string         `json:"signature"`
}

func readFirst(paths []string) string {
	for _, p := range paths {
		if b, err := os.ReadFile(p); err == nil {
			if s := strings.TrimSpace(string(b)); s != "" {
				return s
			}
		}
	}
	return ""
}

func computeMachineID() string {
	if ov := strings.TrimSpace(os.Getenv("MOTO_MACHINE_ID_OVERRIDE")); ov != "" {
		return strings.ToUpper(ov)
	}
	cpuModel := runtime.GOARCH
	if b, err := os.ReadFile("/proc/cpuinfo"); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			if strings.HasPrefix(line, "model name") {
				parts := strings.SplitN(line, ":", 2)
				if len(parts) == 2 {
					cpuModel = strings.TrimSpace(parts[1])
					break
				}
			}
		}
	}
	board := strings.TrimSpace(os.Getenv("MOTO_BOARD_SERIAL"))
	if board == "" {
		board = readFirst([]string{
			"/sys/class/dmi/id/board_serial",
			"/sys/class/dmi/id/product_uuid",
			"/etc/machine-id",
		})
	}
	if board == "" {
		board, _ = os.Hostname()
	}
	macSet := map[string]struct{}{}
	if ifaces, err := net.Interfaces(); err == nil {
		for _, iface := range ifaces {
			if iface.Flags&net.FlagLoopback != 0 {
				continue
			}
			mac := strings.ToLower(strings.TrimSpace(iface.HardwareAddr.String()))
			if mac != "" && mac != "00:00:00:00:00:00" {
				macSet[mac] = struct{}{}
			}
		}
	}
	var macs []string
	for m := range macSet {
		macs = append(macs, m)
	}
	sort.Strings(macs)
	raw := fmt.Sprintf("cpu=%s|board=%s|mac=%s", cpuModel, board, strings.Join(macs, ","))
	sum := sha256.Sum256([]byte(raw))
	return strings.ToUpper(hex.EncodeToString(sum[:])[:32])
}

func parseRSAPublicKey(pemText string) (*rsa.PublicKey, error) {
	block, _ := pem.Decode([]byte(pemText))
	if block == nil {
		return nil, fmt.Errorf("invalid PEM")
	}
	pub, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	rsaPub, ok := pub.(*rsa.PublicKey)
	if !ok {
		return nil, fmt.Errorf("not RSA public key")
	}
	return rsaPub, nil
}

func main() {
	filePath := flag.String("file", os.Getenv("LICENSE_FILE"), "Path to license.lic")
	pubPath := flag.String("pubkey", "", "Optional PEM public key path")
	overrideMachine := flag.String("machine-id", "", "Override machine ID for verification")
	printID := flag.Bool("print-machine-id", false, "Print host machine ID and exit")
	flag.Parse()

	actualMachineID := strings.ToUpper(strings.TrimSpace(*overrideMachine))
	if actualMachineID == "" {
		actualMachineID = computeMachineID()
	}
	if *printID {
		fmt.Println(actualMachineID)
		return
	}

	pubPEM := embeddedPublicKeyPEM
	if *pubPath != "" {
		b, err := os.ReadFile(*pubPath)
		if err != nil {
			fmt.Fprintf(os.Stderr, "LICENSE_MISSING: %v\n", err)
			os.Exit(2)
		}
		pubPEM = string(b)
	} else if envPub := strings.ReplaceAll(os.Getenv("LICENSE_PUBLIC_KEY"), `\n`, "\n"); strings.TrimSpace(envPub) != "" {
		pubPEM = envPub
	}

	pubKey, err := parseRSAPublicKey(pubPEM)
	if err != nil {
		fmt.Fprintf(os.Stderr, "LICENSE_MISSING: invalid public key: %v\n", err)
		os.Exit(2)
	}

	raw, err := os.ReadFile(*filePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "LICENSE_MISSING: %v\n", err)
		os.Exit(2)
	}

	var env Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		fmt.Fprintf(os.Stderr, "LICENSE_MALFORMED: %v\n", err)
		os.Exit(2)
	}

	canonical, err := json.Marshal(env.Payload)
	if err != nil {
		fmt.Fprintf(os.Stderr, "LICENSE_MALFORMED: %v\n", err)
		os.Exit(2)
	}
	sig, err := base64.StdEncoding.DecodeString(env.Signature)
	if err != nil {
		fmt.Fprintln(os.Stderr, "LICENSE_INVALID_SIGNATURE: bad base64 signature")
		os.Exit(2)
	}
	digest := sha256.Sum256(canonical)
	if err := rsa.VerifyPKCS1v15(pubKey, crypto.SHA256, digest[:], sig); err != nil {
		fmt.Fprintln(os.Stderr, "LICENSE_INVALID_SIGNATURE: RSA signature check failed")
		os.Exit(2)
	}

	if strings.ToUpper(strings.TrimSpace(env.Payload.MachineID)) != actualMachineID {
		fmt.Fprintf(os.Stderr, "LICENSE_MISMATCH: expected=%s actual=%s\n", env.Payload.MachineID, actualMachineID)
		os.Exit(3)
	}

	now := time.Now().UTC()
	issuedAt, err1 := time.Parse(time.RFC3339, env.Payload.IssuedAt)
	expiresAt, err2 := time.Parse(time.RFC3339, env.Payload.ExpiresAt)
	if err1 != nil || err2 != nil {
		fmt.Fprintln(os.Stderr, "LICENSE_MALFORMED: invalid timestamp")
		os.Exit(2)
	}
	if now.Add(5 * time.Minute).Before(issuedAt) {
		fmt.Fprintf(os.Stderr, "LICENSE_CLOCK_ROLLBACK: now=%s issued_at=%s\n", now.Format(time.RFC3339), env.Payload.IssuedAt)
		os.Exit(4)
	}
	if now.After(expiresAt) {
		fmt.Fprintf(os.Stderr, "LICENSE_EXPIRED: expired_at=%s\n", env.Payload.ExpiresAt)
		os.Exit(5)
	}

	fmt.Printf("LICENSE_OK tenant=%s machine_id=%s expires_at=%s concurrency=%d\n",
		env.Payload.TenantName, actualMachineID, env.Payload.ExpiresAt, env.Payload.MaxConcurrency)
}
