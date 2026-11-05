import React from "react";

import alarmClockIcon from "../assets/icons/alarm-clock.png";
import bellIcon from "../assets/icons/bell.png";
import bellOffIcon from "../assets/icons/bell-off.png";
import bloodDropIcon from "../assets/icons/blood-drop.png";
import boltIcon from "../assets/icons/bolt.png";
import buildingIcon from "../assets/icons/building.png";
import cameraIcon from "../assets/icons/camera.png";
import celebrationIcon from "../assets/icons/celebration.png";
import chartIcon from "../assets/icons/chart.png";
import checkIcon from "../assets/icons/check.png";
import clipboardIcon from "../assets/icons/clipboard.png";
import closeIcon from "../assets/icons/close.png";
import clockIcon from "../assets/icons/clock.png";
import deliveryTruckIcon from "../assets/icons/delivery-truck.png";
import documentIcon from "../assets/icons/document.png";
import documentScrollIcon from "../assets/icons/document-scroll.png";
import editIcon from "../assets/icons/edit.png";
import emptyInboxIcon from "../assets/icons/empty-inbox.png";
import errorIcon from "../assets/icons/error.png";
import eyeIcon from "../assets/icons/eye.png";
import explosionIcon from "../assets/icons/explosion.png";
import familyIcon from "../assets/icons/family.png";
import globeIcon from "../assets/icons/globe.png";
import handshakeIcon from "../assets/icons/handshake.png";
import hospitalIcon from "../assets/icons/hospital.png";
import hourglassIcon from "../assets/icons/hourglass.png";
import inboxIcon from "../assets/icons/inbox.png";
import keyIcon from "../assets/icons/key.png";
import lightbulbIcon from "../assets/icons/lightbulb.png";
import locationIcon from "../assets/icons/location.png";
import lockIcon from "../assets/icons/lock.png";
import megaphoneIcon from "../assets/icons/megaphone.png";
import navigationIcon from "../assets/icons/navigation.png";
import noteIcon from "../assets/icons/note.png";
import outboxIcon from "../assets/icons/outbox.png";
import packageIcon from "../assets/icons/package.png";
import penIcon from "../assets/icons/pen.png";
import personIcon from "../assets/icons/person.png";
import pinIcon from "../assets/icons/pin.png";
import plusIcon from "../assets/icons/plus.png";
import printIcon from "../assets/icons/print.png";
import prohibitedIcon from "../assets/icons/prohibited.png";
import refreshIcon from "../assets/icons/refresh.png";
import rocketIcon from "../assets/icons/rocket.png";
import saveIcon from "../assets/icons/save.png";
import scrollIcon from "../assets/icons/scroll.png";
import searchIcon from "../assets/icons/search.png";
import settingsIcon from "../assets/icons/settings.png";
import shieldIcon from "../assets/icons/shield.png";
import speakerIcon from "../assets/icons/speaker.png";
import stopIcon from "../assets/icons/stop.png";
import stopwatchIcon from "../assets/icons/stopwatch.png";
import syringeIcon from "../assets/icons/syringe.png";
import trashIcon from "../assets/icons/trash.png";
import usersIcon from "../assets/icons/users.png";
import warningIcon from "../assets/icons/warning.png";
import crownIcon from "../assets/icons/crown.png";
import calendarIcon from "../assets/icons/calendar.png";

const ICONS = {
  alarmClock: alarmClockIcon,
  bell: bellIcon,
  bellOff: bellOffIcon,
  bloodDrop: bloodDropIcon,
  bolt: boltIcon,
  building: buildingIcon,
  camera: cameraIcon,
  celebration: celebrationIcon,
  chart: chartIcon,
  check: checkIcon,
  clipboard: clipboardIcon,
  close: closeIcon,
  clock: clockIcon,
  deliveryTruck: deliveryTruckIcon,
  document: documentIcon,
  documentScroll: documentScrollIcon,
  edit: editIcon,
  emptyInbox: emptyInboxIcon,
  error: errorIcon,
  eye: eyeIcon,
  explosion: explosionIcon,
  family: familyIcon,
  globe: globeIcon,
  handshake: handshakeIcon,
  hospital: hospitalIcon,
  hourglass: hourglassIcon,
  inbox: inboxIcon,
  key: keyIcon,
  lightbulb: lightbulbIcon,
  location: locationIcon,
  lock: lockIcon,
  megaphone: megaphoneIcon,
  navigation: navigationIcon,
  note: noteIcon,
  outbox: outboxIcon,
  package: packageIcon,
  pen: penIcon,
  person: personIcon,
  pin: pinIcon,
  plus: plusIcon,
  print: printIcon,
  prohibited: prohibitedIcon,
  refresh: refreshIcon,
  rocket: rocketIcon,
  save: saveIcon,
  scroll: scrollIcon,
  search: searchIcon,
  settings: settingsIcon,
  shield: shieldIcon,
  speaker: speakerIcon,
  stop: stopIcon,
  stopwatch: stopwatchIcon,
  syringe: syringeIcon,
  trash: trashIcon,
  users: usersIcon,
  crown: crownIcon,
  warning: warningIcon,
  calendar: calendarIcon,
};

function Icon({ name, size = 24, alt = "", className = "", style = {} }) {
  const src = ICONS[name];

  if (!src) {
    if (import.meta.env?.DEV) {
      console.warn(`Icon "${name}" was not found in Icon.jsx`);
    }
    return null;
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        objectFit: "contain",
        display: "block",
        ...style,
      }}
    />
  );
}

export default Icon;
