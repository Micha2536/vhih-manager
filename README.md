# vHiH Manager · Alpha 7.2

Lokale Modulverwaltung für homee. Auf Port **8100** kannst du HiH und MQTT Discovery gleichzeitig nutzen. Unter **Anbindung → HiH + MQTT** wählst du den Weg pro Gerät. Die bisherigen Betriebsarten bleiben verfügbar. Die Standalone-Hue-Bridge bleibt ein separates Projekt.

## Schnellstart direkt von GitHub

Für eine **Neuinstallation auf Raspberry Pi OS 64 Bit** (Bookworm oder Trixie) öffne ein Terminal im gewünschten übergeordneten Ordner. Der Befehl legt dort `vhih-manager` an. Wenn der Manager schon installiert ist, gehe zum [Git-Update](#update-mit-git) oder zum [Archiv-Update](#update-von-alpha-1-bis-71).

Für den Download brauchst du kein GitHub-Konto. Für HiH und den späteren Parallelbetrieb kopiere den ganzen Block ins Terminal. Für reinen MQTT-Betrieb ersetze die letzte Zeile durch `bash install.sh --mqtt`.

```bash
sudo apt update &&
sudo apt install -y git &&
git clone https://github.com/Micha2536/vhih-manager.git &&
cd vhih-manager &&
bash install.sh
```

Der Installer fragt vor der Installation fehlender Docker-Pakete nach. Starte ihn als normaler Benutzer. Falls der Build abbricht, kannst du im Projektordner mit `bash install.sh` fortfahren.

1. Öffne die am Ende angezeigte **Panel-Adresse** im Browser. Der Standardport ist `8100`. Bei belegten HiH-Ports kann der Manager über Ethernet eine eigene IP erhalten.
2. Zeige im Projektordner mit `cat data/access.json` die Zugangsdaten an. Melde dich im Panel als `admin` mit dem Passwort aus dem Feld `admin` an. Für HiH verwendest du `homee` und das Passwort aus dem Feld `homee`. Halte beide Passwörter privat.
3. Richte unter **Module** dein erstes Gerät ein und wähle unter **Anbindung** den Weg zu homee. Für [VELUX ACTIVE](#velux-active-einrichten) benötigst du zusätzlich die private App-Konfiguration.

### Update mit Git

Wenn du den Manager mit `git clone` installiert hast, öffne den Ordner `vhih-manager` und führe den folgenden Block aus. Er sichert zuerst `data/` und `.env`, lädt die Änderungen und startet den Installer. Bewahre die Sicherung privat auf.

```bash
(umask 077 && tar -czf "vhih-sicherung-$(date +%Y%m%d-%H%M%S).tar.gz" data .env) &&
git pull --ff-only &&
bash install.sh
```

![Modulübersicht mit Testlicht](docs/manager.png)

## Parallelbetrieb einrichten

Starte bei einer Neuinstallation mit dem [Schnellstart](#schnellstart-direkt-von-github) und der Standardoption `bash install.sh`. Für parallelen Betrieb neben einer weiteren HiH-Bridge müssen TCP 7681 und UDP 15263 auf einer eigenen IP erreichbar sein. Der Installer prüft die Ports und kann über Ethernet Macvlan einrichten. Für eine bereits mit `--mqtt` eingerichtete Installation bei Portkonflikten zuerst `bash install.sh --macvlan` auf einem geeigneten Ethernet-Host verwenden.

1. Geräte über **Module** einrichten. Wenn du bereits HiH nutzt, kannst du die bisherige Kopplung beibehalten.
2. Unter **Anbindung → HiH + MQTT** die IP des homee-Brokers und den Port eintragen. Im Regelfall ist das die homee-IP und Port 1883.
3. Pro Gerät **homee in homee**, **MQTT Discovery** oder **Nur lokal** wählen. Nur für kompatible Geräte wird MQTT angeboten. Mindestens ein MQTT-Gerät auswählen und bei Bedarf **Steuern** freigeben. Beim Wechsel aus dem reinen HiH-Modus sind die bisherigen Geräte mit HiH vorbelegt. Im Parallelbetrieb bleiben neu hinzukommende Geräte zunächst lokal.
4. **Anbindung übernehmen** und beide Verbindungsanzeigen prüfen. Bei einer Erstinstallation die virtuelle Bridge einmal über „homee in homee“ hinzufügen. Die MQTT-Geräte meldet der Manager separat an.

Ein Gerät wird nur über den gewählten Weg angeboten. Auch Befehle und Statusmeldungen werden getrennt. Das Panel kann weiterhin alle Geräte bedienen. Beim Wechsel des Wegs können alte Einträge in homee bestehen bleiben. Die internen IDs und Regeln in homee werden nicht automatisch verschoben.

## Update von Alpha 1 bis 7.1

Dieser Weg ist für Installationen aus dem TAR-Archiv gedacht.

Kopiere `vhih-manager-alpha7.2.tar.gz` direkt in den vorhandenen Projektordner `vhih-manager` neben `install.sh`. Öffne diesen Ordner im Terminal und führe dort die folgenden Befehle aus. Der erste Befehl sichert `data/` und `.env` im selben Ordner. Bewahre die Sicherung privat auf. Bestehende Gerätezuordnungen und der gewählte Modus bleiben beim Update erhalten. Der Parallelbetrieb wird erst nach Auswahl im Panel aktiv.

```bash
(umask 077 && tar -czf "vhih-sicherung-$(date +%Y%m%d-%H%M%S).tar.gz" data .env) &&
tar -xzf vhih-manager-alpha7.2.tar.gz --strip-components=1 &&
bash install.sh
```

## Alternative Neuinstallation aus dem Archiv

Mit `bash install.sh` sind die Portprüfung und HiH aktiv. Für eine reine MQTT-Installation stattdessen `bash install.sh --mqtt` verwenden.

Für eine neue Installation unter Raspberry Pi OS 64 Bit. Öffne im Terminal den Ordner, in dem das Archiv liegt. Führe den Block als normaler Benutzer aus. Er legt darin den Projektordner `vhih-manager` an. Ein vorhandener Ordner wird absichtlich nicht überschrieben.

```bash
mkdir vhih-manager &&
tar -xzf vhih-manager-alpha7.2.tar.gz -C vhih-manager --strip-components=1 &&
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
- **Modbus TCP und MQTT-Eingang** · Messwerte eines Geräts zusammenfassen. Über MQTT sind auch Schalter möglich.
- **MotionBlinds und VELUX ACTIVE** · Position eines Antriebs lesen und ändern. MotionBlinds erkennt Motoren nach Eingabe der Gateway-IP und des Secretcodes.
- **homee-Tool** · Der neue Link unter Module und Diagnose ersetzt das alte Debug-Werkzeug.

Manuell angelegte Geräte behalten beim Pausieren ihre IDs ab 10000. Der Manager bricht bei ID-Konflikten ab. Änderungen an Geräten oder Anbindung starten den gemeinsamen Dienst neu. Die Weboberfläche bleibt erreichbar.

### Modbus TCP und MQTT-Eingang

Beide Module erlauben ein bis neun Attribute pro Gerät. Wähle **Modul → Gerät anlegen**, vergib einen Namen und füge bei Bedarf weitere Attribute hinzu. Die Nummern und Instanzen bestehender Attribute bleiben beim Bearbeiten erhalten. Für einen anderen Typ ein neues Attribut anlegen. Entfernte Attribute verlieren ihre Zuordnung zu Automationen.

**Modbus TCP** liest Input-Register (FC 04) und Holding-Register (FC 03). Die Abfrage beginnt bei Adresse 0. Übernimm IP, Port, Unit-ID, Wortfolge und Adressen aus der Dokumentation deines Geräts. Beispiel für einen Temperaturfühler mit dem Rohwert −45 und einer Auflösung von 0,1 °C pro Schritt. Wähle **Temperatur**, **Int16** und Faktor **0,1**. Im Panel erscheinen −4,5 °C. Unterstützt sind auch UInt16, Int32, UInt32 und Float32. Ein fehlgeschlagenes Register setzt das Gerät bis zum nächsten erfolgreichen Durchlauf auf unerreichbar. Es werden keine Register geschrieben.

![Modbus-Konfiguration mit Beispieldaten](docs/modbus.png)

**MQTT-Eingang** abonniert konkrete Themen auf deinem lokalen Broker. Das ist unabhängig von der Ausgabe über **Anbindung → MQTT Discovery**. Die Ausgabe kann zum Beispiel über HiH erfolgen.

- Für die Nachricht `{"raum":{"temperatur":21.5}}` auf `haus/kueche/status` wählst du Temperatur, das genannte Statusthema und den JSON-Pfad `raum.temperatur`. Bei einem reinen Zahlenwert bleibt der Pfad leer.
- Für einen Schalter gibst du zum Beispiel `haus/licht/status` und `haus/licht/set` an. Der Manager sendet `ON` oder `OFF` ohne Retain. Erst die Rückmeldung ändert den angezeigten Zustand. Als Status sind auch true/false und 1/0 möglich.
- Nach Verbindungsaufbau wartet das Gerät auf einen gültigen Wert für jedes konfigurierte Attribut. Verwende regelmäßig gesendete oder gespeicherte Statusmeldungen. Ohne neue Nachrichten bleibt der letzte Wert bei bestehender Verbindung sichtbar.
- Vermeide Rückkopplungen auch zwischen verschiedenen Geräten. Wildcards und die Namensräume `vhih/` und `homeassistant/` sind für Eingänge gesperrt. Der Broker darf keine weiteren Befehle aus den Statusthemen erzeugen.

### Zugangsdaten für den MQTT-Eingang

Nur für einen Eingangsbroker mit Login nötig. Die Datei liegt ausschließlich im Datenordner des Pi. Die Vorlage enthält leere Felder. Ersetze die Beispieladressen durch die Werte im Panel und trage nur die benötigten Schlüssel ein. Das Panel liefert die Datei nicht an den Browser aus.

```bash
# Im Projektordner vhih-manager ausführen
test -e data/modules.json || install -m 600 examples/modules.json data/modules.json
nano data/modules.json
```

Der Eintrag `mqtt:IP:Port` gilt für den Eingangsbroker. Verwende einen eigenen Benutzer mit Rechten nur für die gewählten Themen. Bereits gespeicherte MotionBlinds-Einträge beibehalten. Nach Änderungen den Bridge-Dienst im Panel neu starten.

### Antriebe

**MotionBlinds in der homee-App** · Der Manager verwendet für Rollos das Profil 2004 und das Symbol `nodeicon_shutter`. Bestehende Geräte- und Attribut-IDs bleiben erhalten. Unter **Live-Log → System** zeigen `GET:all` und `GET:Nodes` die über die Verbindung gesendeten MotionBlinds-IDs. Damit lässt sich der Versand prüfen. Die Anzeige in der App bestätigt der Eintrag nicht.

**Akkuspannung im Rollo-Profil** · Unter **MotionBlinds → Bearbeiten → Akkuspannung in HiH** kannst du pro Rollo die Anzeige ändern. Die bisherige Attribut-ID bleibt erhalten. Bestehende Geräte ohne Auswahl verwenden ab Alpha 6.10 die Textanzeige. Das Panel und MQTT verwenden weiterhin den numerischen Spannungswert.

- **Software-Version · Text** (Typ 45) zeigt die Spannung als Text wie `12,34 V` an. Ohne positiven Messwert steht hier ein Strich.
- **Aktueller Verbrauch · V** (Typ 3) überträgt den Zahlenwert mit der Einheit V. Je nach App kann er in Verbrauchsauswertungen auftauchen.
- **Spannung · V** (Typ 195) entspricht dem ursprünglichen Attribut, das manche Rollo-Ansichten ausblenden.

**Fahrzustand** · Attribut 135 meldet 0 für geöffnet, 1 für geschlossen, 2 für gestoppt, 3 für öffnet und 4 für schließt. Nur 0, 1 und 2 sind als Befehle zulässig. Der Manager leitet die Richtung beim Versand aus dem Befehl und der letzten gemessenen Position ab. Ein Positionsreport beendet die Fahranzeige. 0 % entspricht geöffnet und 100 % geschlossen. Zwischenpositionen gelten bei einem abschließenden Report als gestoppt. Ohne Report beendet eine Abfrage am Ziel oder nach 30 Sekunden ohne Positionsänderung die Fahranzeige. Bei externer Bedienung ohne Startmeldung wird der gemeldete Endzustand angezeigt.

**MotionBlinds einrichten**

1. Unter **Module → MotionBlinds → Gateway anlegen** die IPv4-Adresse des Gateways und seinen festen Secretcode eintragen oder den Node-RED-Zugang wählen. Im vorhandenen HTTP-Panel den Code nur im vertrauenswürdigen Heimnetz eingeben.
2. **Geräte abfragen** lädt die Motoren des Gateways. Der Manager versucht, die Position von bis zu sechs Motoren zu lesen. Für die Übernahme muss mindestens einer antworten. Die Abfrage bewegt keinen Motor.
3. Ein oder mehrere Rollos auswählen und jeweils einen eindeutigen Namen vergeben. Die MAC kommt direkt vom Gateway. Schon vorhandene Geräte sind gekennzeichnet. Die Auswahl ist zehn Minuten gültig.
4. Übertragungsweg wählen und **Geräte übernehmen** anklicken. Die ausgewählten Motoren erhalten jeweils eine eigene Geräte-ID. Der Dienst startet einmal neu. Die Anbindung kann danach pro Gerät geändert werden.

**Node-RED · Access Token** · Wähle diesen Zugang für einen fertigen 32-stelligen Hex-Wert aus dem Feld `access_token` des Inject-Knotens. Der Manager sendet ihn direkt an die Gateway-IP, beim Lesen als `AccessToken`, beim Fahren als `accessToken`. Er verwendet UDP 33465 und eine 13-stellige Millisekunden-ID. Falls der Token ungültig wird, muss er erneuert werden. Bei gespeichertem Zugang das Feld leer lassen.

**Schlüssel und Token im Standardmodus** · Verwende den festen Secret Key des Gateways wie in SHB. Der Manager liest das Feld `token` aus `GetDeviceListAck` und berechnet damit den `accessToken` für `ReadDevice` und `WriteDevice`. Ab Alpha 6.3 wird der Secretcode wie in SHB als UTF-8 auf 16 Byte begrenzt und bei Bedarf mit Nullbytes aufgefüllt. Einen fertigen accessToken hier nicht eintragen. Positionsangaben in `currentPosition` oder `position` werden als Zahl oder Zahlen-Text akzeptiert. Eine fehlende Position ist kein Nachweis für einen falschen Schlüssel.

Der Manager speichert den Code erst bei der Übernahme unter `motion:IP` in `data/modules.json`. Bei späteren Abfragen desselben Gateways das Codefeld leer lassen. Ein geänderter Code gilt nach Bestätigung für alle zugehörigen Motoren. Bisherige Einträge aus Alpha 5 bleiben erhalten. Zum Aktualisieren eines eingerichteten Gateways **Bearbeiten** öffnen, den Code eingeben, erneut abfragen und den bisherigen Motor auswählen.

![Geräteauswahl am simulierten MotionBlinds-Gateway](docs/motionblinds.png)

Unterstützt wird der Motortyp `10000000`. Die Bridge muss vom Container über UDP 32100 erreichbar sein. Antworten werden auf UDP 32200 oder im Node-RED-Modus auf UDP 33465 empfangen. Der Manager fragt Position und verfügbare Akkuspannung alle 15 Sekunden ab. Stelle sicher, dass kein zweiter Dienst die Antworten auf diesem Port belegt.

#### UDP-Diagnose

Alpha 6.2 erkennt Motor-IDs mit 12 oder 16 Hexadezimalstellen. Die letzten vier Stellen einer langen Kennung bleiben erhalten. So werden zwei Motoren am selben Gateway getrennt verwaltet. Der Manager bündelt gleichzeitige Geräteabfragen pro Gateway. Das ermöglicht die Zuordnung von Antworten ohne `msgID` auch dann, wenn mehrere Rollos gleichzeitig abgefragt werden. Die Positionsabfragen bleiben pro Motor getrennt.

Im Standardmodus sendet der Manager von seinem lokalen UDP-Port 32200 an Port 32100 des Gateways. Der Standardmodus verwendet eine 17-stellige Nachrichten-ID im Format `YYYYMMDDhhmmssSSS` und zeigt den Empfangsport in der Motorliste an. Auf Port 32101 sind zusätzlich direkte Antworten möglich, wenn kein anderer Dienst den Port belegt. Bei einem Konflikt versucht der Manager dort nur Multicast. Siehe [MotionBlinds API, Seite 26](https://loxone-website-prod.nbg1.your-objectstorage.com/uploads/sites/9/2021/08/Motion-Blind-API.pdf#page=26). Ab Alpha 6.1 reserviert er den jeweiligen lokalen Antwortport exklusiv und hört zusätzlich auf Multicast 238.0.0.18 an Port 32101, sofern verfügbar. Leseantworten ohne Nachrichten-ID werden nur bei eindeutiger Zuordnung zum Gateway und zur Anfrage akzeptiert. Bei abweichender 17-stelliger ID kann der Manager eine gültige Positionsmeldung vom Gateway-Port 32100 auf dem eigenen Antwortport übernehmen, wenn genau eine Leseanfrage für diesen Motor offen ist. Eine passende Antwort hat für 250 ms Vorrang. Der Manager verarbeitet außerdem Positionsmeldungen auf UDP 32101 für bekannte Motoren anhand der Gateway-IP und der Motor-MAC. Eine passende Antwort `WriteDeviceAck` oder `DeviceWriteAck` bestätigt den Befehl. Die gemessene Position kommt aus dem separaten `Report` oder einer Leseantwort. Der Report darf eine eigene Nachrichten-ID haben. Bei fehlender eindeutiger Fahrbestätigung zeigt das Panel „Gesendet · Bestätigung fehlt“ an. Der Manager wiederholt die Fahrt nicht automatisch. Die gemessene Position wird unabhängig davon aktualisiert.

Bei parallel laufendem SHB oder Node-RED auf dem Pi prüfen, welche Dienste denselben Netzwerkbereich verwenden.

```bash
sudo docker inspect -f '{{.Name}}  {{.HostConfig.NetworkMode}}' $(sudo docker ps -q)
sudo ss -lunp | grep -E ':(32101|32200|33465)([[:space:]]|$)'
```

Der zweite Befehl zeigt die Sockets im Netzwerkbereich des Hosts. Bei `host` teilen sich Container die Ports mit dem Pi. Der Manager mit eigener Macvlan-IP nutzt einen getrennten Netzwerkbereich. Im DHCP-Modus teilt sich der Manager diesen mit dem DHCP-Container. Ein belegter Port im Host allein beweist dann keinen Konflikt. Das Panel unterscheidet einen belegten Antwortport von einer Zeitüberschreitung und einer abweichenden Nachrichten-ID.

### VELUX ACTIVE einrichten

Die experimentelle Cloud-Anbindung unterstützt Rollläden und Dachfenster des Typs `NXO`. Die Suche löst keine Fahrt aus. Ein VELUX-Konto pro Manager wird unterstützt.

1. Hinterlege die App-Konfiguration aus eigener autorisierter VELUX-Integration einmalig unter `data/velux-client.json` mit `client_id`, `client_secret` und optional `sign_key_id`. Eine bestehende `data/velux.json` mit App-Zugang und Refresh-Token funktioniert weiter. App-Schlüssel sind nicht im Archiv enthalten.
2. Öffne das Panel über eine geschützte Verbindung. Bei HTTP zum Beispiel auf deinem Rechner mit `ssh -L 18100:127.0.0.1:8100 BENUTZER@PI-IP` im Host-Modus einen Tunnel aufbauen und im Browser `http://127.0.0.1:18100/` aufrufen. Das normale HTTP-Panel verschlüsselt die Eingaben auf dem Weg zum Pi nicht.
3. Unter **Module → VELUX ACTIVE → Antriebe anlegen** E-Mail und Passwort eingeben und **Geräte abrufen** wählen. Nach erfolgreicher Suche mit gefundenen Motoren speichert der Manager App-Zugang und Refresh-Token in `data/velux.json` mit Dateimodus 600. E-Mail und Passwort werden nicht in die Konfiguration geschrieben. Für spätere Abfragen beide Felder leer lassen.
4. Haus, Motor und Position prüfen. Gewünschte Rollläden markieren, Namen anpassen und den Übertragungsweg wählen. Pro Auswahl ist ein Übertragungsweg möglich. Für verschiedene Wege die Auswahl in getrennten Schritten übernehmen. Bereits angelegte Motoren sind gesperrt. Die letzte Abfrage bleibt zehn Minuten gültig.
5. Die Position wird regulär alle 60 Sekunden gelesen. Nach einem Befehl folgt eine zusätzliche Abfrage nach acht Sekunden. Die Suche und die Steuerung wurden mit einer simulierten Cloud getestet.

#### Dachfenster mit dem Gateway koppeln (Beta)

Die Beta-Kennzeichnung gilt für die VELUX-Fenstersteuerung. Das Panel zeigt sie bei der Kopplung, in der Geräteauswahl und an jedem eingerichteten Fenster. Rollläden behalten ihre bisherigen Bedienelemente.

Der Manager erkennt Fenster über `velux_type=window`. Fehlt der Produkttyp, prüfe die Zuordnung und wähle bei Bedarf **Dachfenster**. Die Auswahl erfolgt unter **Antriebe anlegen** auch dann, wenn das Fenster in Alpha 7.0 schon als Rollladen gespeichert wurde.

1. Geräte abrufen. Für jedes betroffene Gateway die lokale IPv4-Adresse des VELUX-Gateways eintragen. Der Pi muss es im Heimnetz auf TCP 25050 erreichen. Keine Portweiterleitung ins Internet einrichten.
2. **Kopplung starten** anklicken. Erst wenn die LED grün blinkt, die Konfigurationstaste kurz drücken. Innerhalb von 90 Sekunden **Taste gedrückt · Kopplung abschließen** wählen. Bei mehreren Gateways nacheinander vorgehen.
3. Das Fenster auswählen und übernehmen. Bei einem vorhandenen Eintrag bleiben ID, Name und Übertragungsweg erhalten. Die Kopplung selbst bewegt keine Antriebe. Die lokale Datei `data/velux-windows.json` und Sicherungen vertraulich behandeln.
4. Eine erste Fahrt nur unter Aufsicht und mit freiem Fahrweg testen. Fensterbefehle laufen über die Cloud, ohne den Regenschutz zu übersteuern. **Position halten** verwendet die letzte abgefragte Position und kann verzögert reagieren. Zum direkten Stoppen den VELUX-Bedientaster verwenden.

Die Implementierung orientiert sich am [Kopplungsablauf von ha-velux-active](https://github.com/Niek/ha-velux-active#pairing-with-your-gateway). Mit simuliertem Gateway getestet. Die tatsächliche Kompatibilität mit der installierten Firmware muss vor Ort geprüft werden.

Bei beiden Antrieben steht 0 % für offen und 100 % für geschlossen. Unter **Geräte** das Gerät aufklappen. Neben Auf und Ab gibt es einen Positionsregler. MotionBlinds sendet einen Stoppbefehl. Bei VELUX setzt **Position halten** die zuletzt abgefragte Position als neues Ziel. Das ist kein sofortiger Motorstopp. Die Anzeige folgt der nächsten Statusmeldung. Über MQTT Discovery meldet der Manager Antriebe als `cover`. Die Darstellung und Steuerung im homee-Core ist noch nicht bestätigt. Teste zunächst unter Aufsicht mit freiem Fahrweg.

### Neues homee-Tool

Unter **Module** und **Diagnose** öffnet **homee-Tool öffnen** die externe Seite [homee-tool.de](http://homee-tool.de/) in einem neuen Tab. In der lokalen HTTP-Variante **homee IP** wählen und die IP des Managers eintragen. Bei Macvlan die eigene Container-IP verwenden. Benutzer ist `homee`, das Kennwort steht unter `homee` in `data/access.json`. Der Link übermittelt keine Anmeldedaten. Die Anmeldung erfolgt über das externe Tool. Nur in einem vertrauenswürdigen Netzwerk verwenden.

Für den Zugriff auf die virtuelle Bridge muss **homee in homee** oder **HiH + MQTT** aktiv sein. Die virtuelle Bridge zeigt nur Geräte, die für HiH freigegeben sind. Um die über MQTT angelernten Geräte zu sehen, im Tool das echte homee auswählen.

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
- Unterstützt sind JSON-Lichter, Schalter, Antriebe, Bewegung, Helligkeit, Temperatur, Luftfeuchte, Batterie, Spannung, Leistung und Energie. Tastenereignisse, Drehregler und Identifikation werden nicht exportiert. Bei gemischten Geräten werden nur unterstützte Funktionen gemeldet. Die tatsächliche Darstellung der Komponenten ist vom homee-Core abhängig.
- Discovery wird dauerhaft unter `homeassistant/device/vhih_<UID>_<ID>/config` veröffentlicht. Status unter `vhih/<UID>/<ID>/state` ist nicht dauerhaft und wird bei Änderungen und regelmäßig erneut gesendet. Befehle gehen an `vhih/<UID>/<ID>/set`. UID und Geräte-ID müssen stabil bleiben. Der Manager verwendet einen eigenen Namensraum neben SHB.
- Abwählen oder Wechsel der Anbindung löscht die betreffenden gespeicherten Discovery-Meldungen. Der alte Broker muss dafür erreichbar sein. Eine Abschaltung des Containers allein hebt die Freigabe nicht auf. Offline-Geräte senden keine neuen Werte. Der letzte Zustand kann in homee sichtbar bleiben.
- **Ein Wechsel zwischen HiH und MQTT migriert keine homee-internen IDs oder Automationen.** Vorhandene HiH-Geräte bleiben in homee. Dieselben Geräte nicht zusätzlich über SHB, eine parallele Hue-Bridge oder MQTT freigeben, wenn Duplikate vermieden werden sollen.

## Netzwerk für HiH und Parallelbetrieb

Bei der Erstinstallation `bash install.sh` ohne `--mqtt` verwenden. Der Installer prüft TCP 7681 und UDP 15263. Bei Konflikten versucht er über Ethernet Macvlan mit DHCP. Die MAC im Router reservieren. Panel und Kopplung über die angezeigte Container-IP aufrufen. Bei einer frischen Installation lautet die Kennung `VHIHMANAGER`. Benutzer `homee`, Passwort im Feld `homee` von `data/access.json`. Ein Wechsel zu HiH im Panel erfordert freie Ports. Für den Wechsel auf eine separate IP gibt es `bash install.sh --macvlan`.

## Daten und Betrieb

Nur in einem zugriffsbeschränkten Heimnetz verwenden. Das Panel verwendet HTTP Basic über HTTP. Die MQTT-Discovery-Ausgabe ist in dieser Alpha für einen lokalen Broker ohne TLS und ohne Benutzeranmeldung ausgelegt. Wer auf die freigegebenen Themen schreiben darf, kann Geräte steuern. Keine Portweiterleitung ins Internet einrichten.

- Eigener Compose-Projektname `vhih-manager`, eigenes `./data` und eigene `.env`. Die Sicherung unter Diagnose enthält nur die Hue-Zuordnungen.
- Für eine vollständige Sicherung den Manager anhalten und `data/` sowie `.env` privat sichern. Keine zwei Instanzen mit derselben UID oder MAC betreiben.
- Für Tests mit den Daten der Standalone-Hue-Bridge nur eine vollständige private Kopie des gestoppten Dienstes verwenden. Die bisherige Kennung `HUEBRIDGE`, Identität, Schlüssel und `HUEBRIDGE-22.json` werden weiter gelesen. Für eine frische parallele Testinstallation ein leeres Datenverzeichnis nutzen. Das alte hihmodul-Format `ids.json` und `nodes.json` wird nicht importiert.
- Status und Log im Projektordner mit `docker compose ps` und `docker compose logs --tail 100 -f bridge` prüfen.

## Entwicklung

Node.js 22 oder 24, `npm ci --ignore-scripts` und `npm test`. Aedes ist ausschließlich der lokale Testbroker. Im Docker-Image werden nur Laufzeitabhängigkeiten installiert. Für den lokalen Erststart ohne HiH `MANAGER_LOCAL=1 PANEL_BIND=127.0.0.1 npm start` verwenden. Alle Screenshots zeigen Testdaten.

[Mobile Ansicht](docs/mobile.png)
