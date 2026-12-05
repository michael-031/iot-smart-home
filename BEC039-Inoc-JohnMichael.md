# Student Details
* **Name**: _INOC, JOHN MICHAEL M_
* **Batch ID**: _BEC039_
* **University Name**: _Cebu Institute of Technology - University_

# Project Title

* Remote-Controlled Door Lock with Status Monitoring

# Problem Statement

* A traditional door lock lacks remote control and verifiable status feedback. A user requires the ability to securely operate a door lock mechanism remotely via the cloud, and the system must provide real-time notification of the lock's state (Locked/Unlocked) via a local indicator, as well as an option for manual override.

# Objectives

* Establish Two-Way Communication: To achieve robust, secure two-way communication between the ESP32 and AWS IoT Core using MQTT (Publish/Subscribe).
* Local Status Indication & Reporting: To use a Button (Sensor) to locally toggle the lock status indicated by the LED (Actuator), and immediately publish this status to the cloud.
* Remote Actuator Control: To receive a command message from AWS IoT Core, and use the contents of that message to control the Servo Motor (Actuator) position (Lock/Unlock).
* Cloud-Driven Automation (Rule): To implement an AWS IoT Rule that reads the device's published status and automatically republishes the corresponding command back to the device, completing the cloud-mediated control loop.

# Key Features

* Manual Status Toggle (Button/LED Actuator): A physical Button press toggles the currentLockState and turns the LED ON (Unlocked) or OFF (Locked).
* Status Feedback (Publish): The device publishes its current local state (e.g., {"status": "LOCKED"} or {"status": "UNLOCKED"}) to the .../data MQTT topic immediately upon local state change.
* Remote Command (Subscribe): The device subscribes to the .../commands MQTT topic and uses the messageHandler to receive and parse remote JSON commands (e.g., {"command": "lock"}).
* Actuator Control (Servo Motor): Based on the received cloud command ("lock" or "unlock"), the Servo Motor is controlled to move to the 0 deg (Locked) or 90 deg (Unlocked) position.
* Cloud-Mediated Control Loop: An AWS IoT Rule monitors the published status and automatically republishes the matching command to ensure the Servo always reflects the last known status sent by the device (either local or cloud-initiated).

# Diagram 1: System Diagram

![Diagram 1: System Diagram](images/diagram01.png)


**Components used**:

| Component | Type | Description | Function in Project |
|-----------|------|-------------|---------------------|
| ESP32 | Microcontroller | ESP32 Dev Module | Core processing and Wi-Fi/MQTT communication |
| Servo Motor (SG90) | Actuator | Rotary actuator controlled by PWM | Simulates the physical lock/unlock mechanism |
| Button / Push-button | Sensor | Digital momentary switch | Manual input for local override/status reporting |
| LED (or RGB LED) | Actuator/Indicator | Visual light emitting diode | Visual indication of lock status (Locked/Unlocked) |
| 220Ohms resistor | - | Conductors | Protect LED |
| Jumper Wires | - | Conductors | Connections |

# Diagram 2: Final Output

![Diagram 2: Final Output](images/diagram02.gif)

### Sensor Data Topic (`devices/BEC039-Capstone-Thing-Inoc/data`)

* **Unlocked (`{"status": "UNLOCKED"}`)**:
![Data Topic - Unlocked](images/data-unlocked.png)

* **Locked (`{"status": "LOCKED"}`)**:
![Data Topic - Locked](images/data-locked.png)

### Actuator Command Topic (`devices/BEC039-Capstone-Thing-Inoc/commands`)

* **Unlock Command (`{"command": "unlock"}`)**:
![Commands Topic - Unlock](images/commands-unlock.png)

* **Lock Command (`{"command": "lock"}`)**:
![Commands Topic - Lock](images/commands-lock.png)



# AWS IoT Core Resources Details:

_Provide the details of the AWS IoT Core resources you created for this project._  
_**Reminder:** Replace the sample details below with your own AWS IoT Core resources details._

1. **AWS Iot Core Endpoint**: _qwertyui123456-ats.iot.us-east-1.amazonaws.com_ 
2. **AWS IoT Thing**: 
    * **Name**:     _B039-Capstone-Thing-Inoc_ 
    * **Link**:   _[https://us-west-2.console.aws.amazon.com/iot/home?region=us-west-2#/thing/BEC039-Capstone-Thing-Inoc]_  
                
3. **AWS IoT Certificate**: 
    * **ID**:       _13d49b796914e333c3ea70c6d60b070c31460ae0852ee458dbc4e72ac74e410e_ 
    * **Link**:     _[https://us-west-2.console.aws.amazon.com/iot/home?region=us-west-2#/certificate/13d49b796914e333c3ea70c6d60b070c31460ae0852ee458dbc4e72ac74e410e](https://us-west-2.console.aws.amazon.com/iot/home?region=us-west-2#/certificate/13d49b796914e333c3ea70c6d60b070c31460ae0852ee458dbc4e72ac74e410e)_ 
4. **AWS IoT Policy**: 
    * **Name**:     _B039-Capstone-Policy-Inoc_ 
    * **Link**:     _[https://us-west-2.console.aws.amazon.com/iot/home?region=us-west-2#/policy/BEC039-Capstone-Policy-Inoc]_ 
5. **AWS IoT Rule #1**: 
    * **Name**:     _B039_Capstone_Rule01_Inoc_ 
    * **Link**:     _[https://us-west-2.console.aws.amazon.com/iot/home?region=us-west-2#/rule/BEC039_Capstone_Rule01_Inoc]_ 
    * **Description**: _Parses the lock status published by the ESP32 to esp32/capstone/data and republishes the matching servo command ("lock" or "unlock") to esp32/capstone/command_

# ESP32 Details:

1. **Sensor Data Topic**: _devices/BEC039-Capstone-Thing-Inoc/data_ 
2. **Actuator Command Topic**: _devices/BEC039-Capstone-Thing-Inoc/commands_ 
3. **Sample JSON format for Sensor Data Topic**:
    ```json
    {"status":"HIGH"}   //UNLOCKED
    ```
    ```json
    {"status":"LOW"}    //LOCKED
    ```
4. **Sample JSON format for Actuator Command Topic**:
    ```json
    {"command": "lock"}
    ```
    ```json
    {"command": "unlock"}
    ```

# Communication Flow

* Local Trigger (Sensor → Cloud): Button Press (Sensor) → LED Toggle (Local Actuator) → ESP32 Publishes Status (.../data) → AWS IoT Core (Rule Trigger)
* Cloud Loop (Automation → Actuator): AWS IoT Rule (parses status) → AWS Republishes Command (.../commands) → ESP32 Receives Command → Servo Motor Control (Actuator)

# References & Additional Notes
**Resources Used:**
* [AWS IoT Core Developer Guide](https://docs.aws.amazon.com/iot/latest/developerguide/what-is-aws-iot.html) – Things, certificates, policies, and MQTT setup
* [AWS IoT Rules & Republish Action](https://docs.aws.amazon.com/iot/latest/developerguide/republish-rule-action.html) – Rule SQL and republishing commands
* [PubSubClient (MQTT library)](https://github.com/knolleary/pubsubclient) – MQTT publish/subscribe on the ESP32
* [ArduinoJson](https://arduinojson.org/) – Parsing and building JSON payloads
* [ESP32Servo](https://github.com/madhephaestus/ESP32Servo) – Servo motor PWM control
* [PlatformIO Docs](https://docs.platformio.org/) – Project build and library management

**Future Improvements:**
* Build a mobile/web dashboard for remote lock control and access history (e.g., using DynamoDB + SNS notifications).
* Use AWS IoT Device Shadow to keep the lock state in sync even when the device goes offline.


