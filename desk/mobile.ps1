# Windows HTTPS preflight. Only -Start launches the LAN listener.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Address,
    [string]$CaFile,
    [switch]$Start
)

$ErrorActionPreference = 'Stop'
$ip = $null
if (-not [Net.IPAddress]::TryParse($Address, [ref]$ip) -or
    $ip.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork -or
    $ip.ToString() -cne $Address -or
    $Address -notmatch '^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)') {
    throw 'Specify a private IPv4 address in dotted decimal notation.'
}

$bindings = @(Get-NetIPAddress -AddressFamily IPv4 -Type Unicast -AddressState Preferred |
    Where-Object { $_.IPAddress -eq $Address })
if ($bindings.Count -ne 1) {
    throw 'Choose an IPv4 address currently assigned to exactly one interface on this PC.'
}
$profiles = @(Get-NetConnectionProfile -InterfaceIndex $bindings[0].InterfaceIndex)
if ($profiles.Count -ne 1 -or $profiles[0].NetworkCategory -notin @('Private','DomainAuthenticated')) {
    throw 'Use an existing trusted Private or DomainAuthenticated network.'
}

$bundle = '-'
if ($CaFile) {
    $file = Get-Item -LiteralPath $CaFile
    if ($file -isnot [System.IO.FileInfo]) { throw 'CaFile must be a PEM file.' }
    $bundle = $file.FullName
}

# Connect only to a short-lived loopback listener. Verify the LAN IP as the
# certificate identity and require the real dashboard handler to deny an
# unauthenticated API request. This process never opens the workspace database.
$test = @'
import http.client
import secrets
import socket
import ssl
import sys
import threading

sys.path.insert(0, sys.argv[1])
import core
import server

ip, bundle = sys.argv[2:]
cert, key = core.ROOT / "cert.pem", core.ROOT / "key.pem"
if not cert.is_file() or not key.is_file():
    sys.exit("Install cert.pem and key.pem in the private ReplyDeskData directory first.")

def reject_password():
    raise ValueError("ReplyDesk requires an unencrypted PEM key with restricted file access.")

try:
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key, password=reject_password)
    client = ssl.create_default_context(cafile=None if bundle == "-" else bundle)
    server.TOKEN = secrets.token_urlsafe(32)
    with server.listen("127.0.0.1", 0, tls=True) as test:
        test.origin = f"https://{ip}:8766"
        threading.Thread(target=test.handle_request, daemon=True).start()
        with socket.create_connection(test.server_address, timeout=5) as conn:
            with client.wrap_socket(conn, server_hostname=ip) as https:
                https.sendall(f"GET /api/brands HTTP/1.1\r\nHost: {ip}:8766\r\nConnection: close\r\n\r\n".encode("ascii"))
                with http.client.HTTPResponse(https) as response:
                    response.begin()
                    if response.status != 401:
                        sys.exit("Expected HTTP 401 for a request without a workspace key.")
                print(f"Verified {https.version()} for {ip}. Unauthenticated API request denied.")
except ssl.SSLCertVerificationError as error:
    sys.exit(f"Certificate validation failed: {error.verify_message}. Check IP SAN, dates and CA chain.")
except (OSError, ValueError, http.client.HTTPException) as error:
    sys.exit(f"HTTPS preflight failed: {error}")
'@

$test | python -I -B - $PSScriptRoot $Address $bundle
if ($LASTEXITCODE -ne 0) { throw 'Mobile preflight failed. No LAN listener was started.' }

Write-Output 'Check trust separately on the phone. No firewall or trust settings were changed.'
if (-not $Start) {
    Write-Output 'Preflight only. To serve on the trusted network, stop the existing dashboard and repeat with -Start.'
    return
}

$port = if ($env:REPLY_PORT) { [int]$env:REPLY_PORT } else { 8765 }
$busy = @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in @($port, 8766) })
if ($busy.Count -gt 0) {
    throw "Port $port or 8766 is already in use. Check the existing listener before starting."
}
Write-Output "Starting https://$($Address):8766/ in the foreground. Ctrl+C stops both listeners."
python (Join-Path $PSScriptRoot 'server.py') --lan $Address
if ($LASTEXITCODE -ne 0) { throw 'ReplyDesk exited with an error.' }
