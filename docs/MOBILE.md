# Review ReplyDesk from a phone

The optional Windows helper checks a trusted private network and an existing HTTPS certificate. Without `-Start` the helper listens briefly on loopback only. It leaves the running dashboard, firewall, scheduled tasks and certificate stores alone. This is a single-owner workspace. The phone can see and edit all brands after unlocking.

## Prepare a trusted connection

1. On the PC, identify the network shared with your phone. Use a private IPv4 address on a trusted network. Match the interface indexes in the two commands below. The helper accepts an existing Private or DomainAuthenticated profile. Choose another network if the profile is public. See Microsoft's [address](https://learn.microsoft.com/en-us/powershell/module/nettcpip/get-netipaddress) and [profile](https://learn.microsoft.com/en-us/powershell/module/netconnection/get-netconnectionprofile) references.

   ```powershell
   Get-NetIPAddress -AddressFamily IPv4 -Type Unicast -AddressState Preferred |
       Select-Object InterfaceIndex, InterfaceAlias, IPAddress
   Get-NetConnectionProfile | Select-Object InterfaceIndex, NetworkCategory
   ```

2. Use a certificate issued by an authority your phone already trusts. Ask the administrator of your private certificate authority for a TLS server certificate with that exact address as an **IP address subject alternative name**. A DNS name containing the digits is insufficient. If the address changes, obtain a certificate covering the new address. Never accept a browser certificate warning. Apple explains [how managed certificates are trusted](https://support.apple.com/en-us/102390).
3. From the same Windows account that runs ReplyDesk, place the leaf certificate followed by intermediates in `cert.pem` and the matching unencrypted server private key in `key.pem`. Both files belong under `%LOCALAPPDATA%\ReplyDeskData`, or under `ReplyDeskData` inside the configured `REPLY_HOME` directory. Keep the directory private and outside the checkout. Never copy the private key to the phone. The helper does not generate root certificates or install trust.
4. Keep TCP 8766 restricted to the trusted phone on the private network. Do not set up public port forwarding. Verify the firewall policy before starting. Avoid granting all Python programs broad inbound access.

## Check the connection

From the repository root in PowerShell, replace the example IP with the PC address. The normal desktop dashboard can remain running during this check.

```powershell
./desk/mobile.ps1 -Address 192.168.1.20
```

If the phone trusts your private CA but Python lacks that root, supply the authenticated CA's **public** PEM bundle for this one validation. This option does not change the phone's trust decisions.

```powershell
./desk/mobile.ps1 -Address 192.168.1.20 -CaFile C:\Private\issuer-root.pem
```

The check loads the server certificate and key, then performs an HTTPS request to a temporary loopback instance of the dashboard handler. It uses the intended LAN address as the certificate identity. [Python's TLS client](https://docs.python.org/3/library/ssl.html#ssl.create_default_context) checks chain trust, validity dates and the IP address. A successful check also verifies that a request without the workspace key returns HTTP 401. The test uses an ephemeral key and never opens the workspace database. It cannot verify the phone's trust settings, network reachability or firewall rules.

## Start and stop

After a successful preflight, stop the existing local dashboard as described in [Setup](SETUP.md). The following explicit launch repeats the check and starts both the original desktop listener and the HTTPS listener in the foreground. Include the same `-CaFile` argument if needed.

```powershell
./desk/mobile.ps1 -Address 192.168.1.20 -Start
```

On the phone, type `https://192.168.1.20:8766/` with the actual address. Confirm the URL and the absence of certificate warnings before entering the private workspace key from `access.txt`. Keep the key out of URLs and messages. Use **Lock** when finished. If the browser cannot connect, check the selected interface, LAN device isolation and firewall scope. If it warns about the certificate, stop and check its issuer, intermediates, IP name and validity.

Press Ctrl+C in the foreground process to stop both listeners. Run `python desk/server.py` to return to desktop-only operation. The existing Windows startup task remains desktop-only.
