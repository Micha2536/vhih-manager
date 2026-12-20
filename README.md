# vHiH Manager · Alpha 4

Lokale Modulverwaltung für homee. Auf Port **8100** kannst du HiH und MQTT Discovery gleichzeitig nutzen. Unter **Anbindung → HiH + MQTT** wählst du den Weg pro Gerät. Die bisherigen Betriebsarten bleiben verfügbar. Die Standalone-Hue-Bridge bleibt ein separates Projekt.

![Modulübersicht mit Testlicht](docs/manager.png)

## Parallelbetrieb einrichten

Bei einer Neuinstallation den folgenden Installationsblock mit **`bash install.sh`** ausführen. Für parallelen Betrieb neben einer weiteren HiH-Bridge müssen TCP 7681 und UDP 15263 auf einer eigenen IP erreichbar sein. Der Installer prüft die Ports und kann über Ethernet Macvlan einrichten. Für eine bereits mit `--mqtt` eingerichtete Installation bei Portkonflikten zuerst `bash install.sh --macvlan` auf einem geeigneten Ethernet-Host verwenden.

1. Geräte über **Module** einrichten. Wenn du bereits HiH nutzt, kannst du die bisherige Kopplung beibehalten.
2. Unter **Anbindung → HiH + MQTT** die IP des homee-Brokers und den Port eintragen. Im Regelfall ist das die homee-IP und Port 1883.
3. Pro Gerät **homee in homee**, **MQTT Discovery** oder **Nur lokal** wählen. Nur für kompatible Geräte wird MQTT angeboten. Mindestens ein MQTT-Gerät auswählen und bei Bedarf **Steuern** freigeben. Beim Wechsel aus dem reinen HiH-Modus sind die bisherigen Geräte mit HiH vorbelegt. Im Parallelbetrieb bleiben neu hinzukommende Geräte zunächst lokal.
4. **Anbindung übernehmen** und beide Verbindungsanzeigen prüfen. Bei einer Erstinstallation die virtuelle Bridge einmal über „homee in homee“ hinzufügen. Die MQTT-Geräte meldet der Manager separat an.

Ein Gerät wird nur über den gewählten Weg angeboten. Auch Befehle und Statusmeldungen werden getrennt. Das Panel kann weiterhin alle Geräte bedienen. Beim Wechsel des Wegs können alte Einträge in homee bestehen bleiben. Die internen IDs und Regeln in homee werden nicht automatisch verschoben.

## Update von Alpha 1 bis 3

Das Archiv ins Home-Verzeichnis kopieren. Zuerst eine private Sicherung von `data/` und `.env` anlegen. Bestehende Gerätezuordnungen und der gewählte Modus bleiben beim Update erhalten. Der Parallelbetrieb wird erst nach Auswahl im Panel aktiv.

```bash
cd ~/vhih-manager &&
(umask 077 && tar -czf "$HOME/vhih-sicherung-$(date +%Y%m%d-%H%M%S).tar.gz" data .env) &&
tar -xzf ~/vhih-manager-alpha4.tar.gz --strip-components=1 &&
bash install.sh
```

## Neuinstallation

Mit `bash install.sh` sind die Portprüfung und HiH aktiv. Für eine reine MQTT-Installation stattdessen `bash install.sh --mqtt` verwenden.

Für eine neue Installation unter Raspberry Pi OS 64 Bit. Kopiere das Archiv in dein Home-Verzeichnis und führe den Block als normaler Benutzer aus. Ein vorhandener Ordner wird absichtlich nicht überschrieben.

```bash
cd ~ &&
mkdir vhih-manager &&
tar -xzf vhih-manager-alpha4.tar.gz -C vhih-manager --strip-components=1 &&
cd vhih-manager &&
bash install.sh &&
cat data/access.json
```

Der Installer fragt vor der Installation fehlender Docker-Pakete. Bei einem abgebrochenen Build im vorhandenen Ordner mit `bash install.sh` fortsetzen. Die Auswahl der Erstinstallation bleibt in `.env` gespeichert.

1. Öffne die angezeigte Adresse im LAN, z. B. `http://<Pi-IP>:8100/`. Melde dich mit `admin` und dem Passwort im Feld `admin` an. Teile die Datei mit niemandem.
2. Für den Parallelbetrieb folge jetzt den vier Schritten oben. Für den MQTT-Einzelbetrieb gilt Folgendes. Mit `--mqtt` startet eine neue Installation im Modus **Nur lokal**. Es werden keine HiH-Ports geöffnet und es wird noch nichts an homee übertragen. Ein eigener Broker im Container ist nicht nötig.
3. Lege unter **Module → Testlicht** ein virtuelles Licht an. Prüfe unter **Geräte** den Schalter und den Dimmer. Testlichtwerte werden beim Neustart zurückgesetzt.
4. Öffne **Anbindung → MQTT Discovery**. Trage die lokale IPv4-Adresse des homee-Brokers und dessen Port ein, normalerweise 1883. Wähle für das Testlicht **MQTT Discovery** in der Geräteliste. Aktiviere **Steuern** zusätzlich, wenn homee Befehle senden darf. Übernimm die Auswahl.
5. Prüfe, ob das Panel den Broker als verbunden anzeigt, ob homee das Gerät anlegt und ob von beiden Seiten aus Schalten und Dimmen funktionieren. Die Anzeige „Verbunden“ bestätigt nur die MQTT-Verbindung. Für MQTT ist keine HiH-Kopplung erforderlich.

![MQTT-Auswahl mit Beispieldaten](docs/mqtt.png)

## Geräte und Module

- **Philips Hue** · Auf `/hue` die lokale IP der physischen Hue Bridge speichern, die Link-Taste drücken und koppeln. Danach den Dienst starten oder neu starten. Die übernommenen Lampen, Räume, optionalen Zonen, unterstützten Taster und Sensoren erscheinen automatisch. Helligkeit, Farbe und Weißtemperatur stehen je nach Ausstattung zur Verfügung. Panel, Ereignisabruf mit Ruheprüfung, Live-Log und Diagnose stammen aus dem Hue-Projekt.
- **Shelly** · Schalter und Steckdosen ab Gen 2 mit lokaler RPC-Schnittstelle ohne Passwort. Pro Shelly wird ein Gerät mit einzeln schaltbaren Kanälen angelegt. Der Manager fragt den Zustand alle zehn Sekunden ab.
- **Testlicht** · Virtueller Schalter und Dimmer ohne Hardware. Die Spalte „Manuell angelegte Geräte“ dient der Verwaltung. Schalten und Dimmen erfolgt unter „Geräte“.
- Die übrigen Module aus dem alten hihmodul-Archiv, unter anderem Modbus, Velux, MotionBlinds und MQTT als Eingangsquelle, sind noch nicht portiert.

Manuell angelegte Geräte behalten beim Pausieren ihre IDs ab 10000. Der Manager bricht bei ID-Konflikten ab. Änderungen an Geräten oder Anbindung starten den gemeinsamen Dienst neu. Die Weboberfläche bleibt erreichbar.

### Shelly hinzufügen und bearbeiten

1. **Module → Shelly anlegen → Shellys suchen** öffnet die Suche im lokalen Netz. Wähle einen Treffer aus. Falls Multicast im Netzwerk oder Container nicht ankommt, trage die private IPv4-Adresse ein und klicke auf **IP prüfen**. Auch eine manuelle Anlage ohne Prüfung ist möglich.
2. Gib dem Gerät einen eindeutigen Namen. Die Prüfung übernimmt alle Schaltkanäle gemeinsam. Bei manueller Anlage trägst du sie mit Kommas getrennt ein, etwa `0, 1`. Die Zählung beginnt bei 0. Die Prüfung liest den Schaltzustand und die verfügbaren Messwerte. Bezug und Einspeisung werden aus dem Vorzeichen der Leistung berechnet. Verbrauch und Erzeugung sind separate Energiezähler. Wähle nur die Messwerte aus, die du brauchst.
3. Im Parallelbetrieb stehen **Nur lokal**, **homee in homee** und **MQTT Discovery** zur Wahl. Aktiviere bei MQTT auf Wunsch die Steuerung. Andere Betriebsarten begrenzen die Auswahl entsprechend. **Anlegen und Dienst starten** speichert das Gerät.
4. Unter **Module** siehst du die Erreichbarkeit. **Bearbeiten** erhält die Manager-ID, auch wenn du die IP änderst. Der ursprüngliche Kanal bleibt für die bestehende Zuordnung erforderlich. Damit wirken vorhandene Befehle künftig auf den neuen Anschluss. Die IDs verbleibender Messwerte bleiben gleich. Reserviere die IP des Shellys im Router, damit sie beim nächsten Start demselben Gerät gehört.

Unter **Geräte** den Shelly aufklappen, um jeden Ausgang einzeln zu schalten. HiH erhält einen gemeinsamen Node. Bei einem neuen Gerät mit den Kanälen 0 und 1 haben beide Schalter den Attributtyp 1 mit den Instanzen 0 und 1. Gleichartige Messwerte erhalten ebenfalls eigene Instanzen. MQTT Discovery verwendet eine gemeinsame Gerätekennung und je Ausgang ein eigenes Befehlsthema. Welche Komponenten homee darstellt, hängt vom Core ab.

**Bestehende Einträge aus Alpha 3** bleiben beim Update zunächst unverändert. Unter **Module → Bearbeiten** den Eintrag öffnen, dessen Manager-ID erhalten bleiben soll. Mit **IP prüfen** alle Kanäle erkennen lassen und die Messwerte kontrollieren. Bei mehreren Einträgen mit derselben IP wird vor dem Zusammenführen nachgefragt. Die übrigen Einträge und deren MQTT-Anmeldungen entfallen. Der gewählte Übertragungsweg und die Steuerfreigabe gelten für alle Ausgänge. Die bisherige Instanz 0 bleibt am ursprünglichen Kanal. Prüfe anschließend in homee die betroffenen Geräte und Homeegramme. Der Manager kann deren interne Zuordnungen nicht übertragen.

**Pausieren** behält die Zuordnung und eine bestehende MQTT-Anmeldung bei. Der Manager sendet für das Gerät keine neuen Werte und führt keine Befehle aus. In homee kann der letzte Zustand sichtbar bleiben. **Aktivieren** nimmt die Abfrage wieder auf.

![Shelly im Manager mit simulierten Kanaldaten](docs/shelly.png)

## MQTT-Verhalten und Grenzen

Der Manager verwendet das Geräteformat von Home Assistant MQTT Discovery nach dem Vorbild des SHB-Servers. [homee Core 2.42.0](https://community.hom.ee/t/homee-2-42-0-ist-da/50923) führte die Funktion ein. Bei Problemen mit der Statusanzeige beachte auch die [Korrekturen in Core 2.42.3](https://community.hom.ee/t/release-notes-homee-core-2-42-3/51096).

- Die Auswahl gilt je Gerät. Anmeldung und Status sind unabhängig von der Steuerfreigabe. Ein reines Anzeigegerät verarbeitet keine MQTT-Befehle, auch falls ein Client ein Bedienelement anzeigt.
- Unterstützt sind JSON-Lichter, Shelly-Schalter, Bewegung, Helligkeit, Temperatur, Batterie, Leistung und Energie. Tastenereignisse, Drehregler und Identifikation werden nicht exportiert. Bei gemischten Geräten werden nur unterstützte Funktionen gemeldet. Die tatsächliche Darstellung der Komponenten ist vom homee-Core abhängig.
- Discovery wird dauerhaft unter `homeassistant/device/vhih_<UID>_<ID>/config` veröffentlicht. Status unter `vhih/<UID>/<ID>/state` ist nicht dauerhaft und wird bei Änderungen und regelmäßig erneut gesendet. Befehle gehen an `vhih/<UID>/<ID>/set`. UID und Geräte-ID müssen stabil bleiben. Der Manager verwendet einen eigenen Namensraum neben SHB.
- Abwählen oder Wechsel der Anbindung löscht die betreffenden gespeicherten Discovery-Meldungen. Der alte Broker muss dafür erreichbar sein. Eine Abschaltung des Containers allein hebt die Freigabe nicht auf. Offline-Geräte senden keine neuen Werte. Der letzte Zustand kann in homee sichtbar bleiben.
- **Ein Wechsel zwischen HiH und MQTT migriert keine homee-internen IDs oder Automationen.** Vorhandene HiH-Geräte bleiben in homee. Dieselben Geräte nicht zusätzlich über SHB, eine parallele Hue-Bridge oder MQTT freigeben, wenn Duplikate vermieden werden sollen.

## Netzwerk für HiH und Parallelbetrieb

Bei der Erstinstallation `bash install.sh` ohne `--mqtt` verwenden. Der Installer prüft TCP 7681 und UDP 15263. Bei Konflikten versucht er über Ethernet Macvlan mit DHCP. Die MAC im Router reservieren. Panel und Kopplung über die angezeigte Container-IP aufrufen. Bei einer frischen Installation lautet die Kennung `VHIHMANAGER`. Benutzer `homee`, Passwort im Feld `homee` von `data/access.json`. Ein Wechsel zu HiH im Panel erfordert freie Ports. Für den Wechsel auf eine separate IP gibt es `bash install.sh --macvlan`.

## Daten und Betrieb

Nur in einem zugriffsbeschränkten Heimnetz verwenden. Das Panel verwendet HTTP Basic über HTTP. MQTT 3.1.1 ist in dieser Alpha für einen lokalen Broker ohne TLS und ohne Benutzeranmeldung ausgelegt. Wer auf die freigegebenen Themen schreiben darf, kann Geräte steuern. Keine Portweiterleitung ins Internet einrichten.

- Eigener Compose-Projektname `vhih-manager`, eigenes `./data` und eigene `.env`. Die Sicherung unter Diagnose enthält nur die Hue-Zuordnungen.
- Für eine vollständige Sicherung den Manager anhalten und `data/` sowie `.env` privat sichern. Keine zwei Instanzen mit derselben UID oder MAC betreiben.
- Für Tests mit den Daten der Standalone-Hue-Bridge nur eine vollständige private Kopie des gestoppten Dienstes verwenden. Die bisherige Kennung `HUEBRIDGE`, Identität, Schlüssel und `HUEBRIDGE-22.json` werden weiter gelesen. Für eine frische parallele Testinstallation ein leeres Datenverzeichnis nutzen. Das alte hihmodul-Format `ids.json` und `nodes.json` wird nicht importiert.
- Status und Log im Projektordner mit `docker compose ps` und `docker compose logs --tail 100 -f bridge` prüfen.

## Entwicklung

Node.js 22 oder 24, `npm ci --ignore-scripts` und `npm test`. Aedes ist ausschließlich der lokale Testbroker. Im Docker-Image werden nur Laufzeitabhängigkeiten installiert. Für den lokalen Erststart ohne HiH `MANAGER_LOCAL=1 PANEL_BIND=127.0.0.1 npm start` verwenden. Alle Screenshots zeigen Testdaten.

[Mobile Ansicht](docs/mobile.png)
