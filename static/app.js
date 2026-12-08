document.addEventListener("DOMContentLoaded", () => {
  // DOM Elements
  const recordBtn = document.getElementById("record-btn");
  const recordLabel = document.getElementById("record-label");
  const langButtons = document.querySelectorAll(".lang-btn");
  const transcriptBox = document.getElementById("transcript-box");
  const clarificationBanner = document.getElementById("clarification-banner");
  const clearTranscriptBtn = document.getElementById("clear-transcript-btn");
  const reminderForm = document.getElementById("reminder-form");
  const reminderTitle = document.getElementById("reminder-title");
  const reminderCategory = document.getElementById("reminder-category");
  const reminderDate = document.getElementById("reminder-date");
  const reminderTime = document.getElementById("reminder-time");
  const reminderRepeat = document.getElementById("reminder-repeat");
  const reminderAlert = document.getElementById("reminder-alert");
  const remindersList = document.getElementById("reminders-list");
  const remindersCount = document.getElementById("reminders-count");

  // State
  let selectedLang = "en";
  let isRecording = false;
  let socket = null;
  let mediaStream = null;
  let mediaRecorder = null;
  let sessionTranscript = "";

  // Language Selector
  langButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isRecording) return;
      langButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedLang = btn.dataset.lang || "en";
    });
  });

  function updateTranscriptView(text, isInterim = false) {
    const clean = (text || "").trim();
    if (!clean) {
      transcriptBox.textContent = "";
      return;
    }
    if (isInterim) {
      transcriptBox.innerHTML = `<span class="transcript-interim">${escapeHtml(clean)}</span>`;
    } else {
      transcriptBox.textContent = clean;
    }
  }

  function showClarification(question) {
    if (question && question.trim()) {
      clarificationBanner.textContent = question.trim();
      clarificationBanner.hidden = false;
    } else {
      clarificationBanner.textContent = "";
      clarificationBanner.hidden = true;
    }
  }

  // Handle direct manual typing into contenteditable transcript box
  transcriptBox.addEventListener("input", () => {
    sessionTranscript = transcriptBox.innerText;
  });

  // Set default form values
  function resetFormDefaults() {
    const today = new Date().toISOString().split("T")[0];
    reminderDate.value = today;
    reminderTime.value = "09:00";
    reminderCategory.value = "General";
    reminderRepeat.value = "None";
    reminderAlert.value = "Morning of event";
    reminderTitle.value = "";
  }
  resetFormDefaults();

  // Load existing reminders
  loadReminders();

  // Record / Stop Button Toggle
  recordBtn.addEventListener("click", () => {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  });

  // Clear transcript
  clearTranscriptBtn.addEventListener("click", () => {
    sessionTranscript = "";
    updateTranscriptView("");
    showClarification("");
  });

  // Start Audio Recording & WebSocket using MediaRecorder (250ms timeslices)
  async function startRecording() {
    try {
      showClarification("");
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws/voice?lang=${encodeURIComponent(selectedLang)}`;
      socket = new WebSocket(wsUrl);
      socket.binaryType = "arraybuffer";

      socket.onopen = () => {
        mediaRecorder = new MediaRecorder(mediaStream);
        mediaRecorder.ondataavailable = async (event) => {
          if (event.data && event.data.size > 0 && socket && socket.readyState === WebSocket.OPEN) {
            const buffer = await event.data.arrayBuffer();
            socket.send(buffer);
          }
        };
        mediaRecorder.start(250);
        isRecording = true;
        recordBtn.classList.add("recording");
        recordLabel.textContent = "Stop Recording";
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "interim") {
            updateTranscriptView(msg.text, !msg.is_final);
          } else if (msg.type === "final") {
            sessionTranscript = msg.transcript || "";
            updateTranscriptView(sessionTranscript, false);

            if (msg.intent) {
              if (msg.intent.needs_clarification) {
                showClarification(msg.intent.clarification_question);
              } else {
                showClarification("");
              }

              if (msg.record && msg.intent.action !== "delete") {
                populateReminderCard(msg.record);
              } else if (msg.intent.title) {
                populateFromIntent(msg.intent);
              }
            }

            if (Array.isArray(msg.reminders)) {
              renderReminders(msg.reminders);
            }
          } else if (msg.type === "ignored") {
            showClarification("");
          } else if (msg.type === "error") {
            showClarification(msg.message || "An error occurred.");
          }
        } catch (e) {
          console.error("Error handling message:", e);
        }
      };

      socket.onerror = (err) => {
        console.error("WebSocket error:", err);
        stopRecording();
      };

      socket.onclose = () => {
        if (isRecording) {
          stopRecording();
        }
      };
    } catch (err) {
      console.error("Microphone access error:", err);
      alert("Unable to access microphone. Please grant audio permissions.");
    }
  }

  function stopRecording() {
    if (!isRecording) return;
    isRecording = false;
    recordBtn.classList.remove("recording");
    recordLabel.textContent = "Record Reminder";

    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
      mediaRecorder = null;
    }

    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }

    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "flush" }));
      setTimeout(() => {
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.close();
        }
      }, 600);
    }
  }

  function populateReminderCard(data) {
    if (data.title) reminderTitle.value = data.title;
    if (data.category) reminderCategory.value = data.category;
    if (data.date) reminderDate.value = data.date;
    if (data.time) reminderTime.value = data.time;
    if (data.repeat) reminderRepeat.value = data.repeat;
    if (data.advance_alert) reminderAlert.value = data.advance_alert;
  }

  function populateFromIntent(intent) {
    if (intent.title) reminderTitle.value = intent.title;
    if (intent.category) reminderCategory.value = intent.category;
    if (intent.due_datetime_ist) {
      const parts = intent.due_datetime_ist.split("T");
      if (parts.length === 2) {
        reminderDate.value = parts[0];
        reminderTime.value = parts[1].slice(0, 5);
      }
    }
  }

  // Save Reminder Form Submit
  reminderForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      title: reminderTitle.value.trim(),
      category: reminderCategory.value,
      date: reminderDate.value,
      time: reminderTime.value,
      repeat: reminderRepeat.value,
      advance_alert: reminderAlert.value,
    };

    try {
      const res = await fetch("/api/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        resetFormDefaults();
        sessionTranscript = "";
        updateTranscriptView("");
        showClarification("");
        await loadReminders();
      }
    } catch (err) {
      console.error("Failed to save reminder:", err);
    }
  });

  // Load Reminders from SQLite API
  async function loadReminders() {
    try {
      const res = await fetch("/api/reminders");
      if (res.ok) {
        const reminders = await res.json();
        renderReminders(reminders);
      }
    } catch (err) {
      console.error("Failed to load reminders:", err);
    }
  }

  function renderReminders(reminders) {
    remindersList.innerHTML = "";
    const count = reminders.length;
    remindersCount.textContent = `${count} ${count === 1 ? "reminder" : "reminders"}`;

    if (count === 0) {
      remindersList.innerHTML = `<div class="empty-state">No saved reminders yet.</div>`;
      return;
    }

    reminders.forEach((r) => {
      const item = document.createElement("div");
      item.className = "reminder-item";

      const repeatText = r.repeat && r.repeat !== "None" ? `Repeat: ${r.repeat}` : "";
      const alertText = r.advance_alert && r.advance_alert !== "None" ? `Alert: ${r.advance_alert}` : "";

      const metaItems = [
        r.category,
        formatDisplayDate(r.date),
        formatDisplayTime(r.time),
        repeatText,
        alertText,
      ].filter(Boolean);

      item.innerHTML = `
        <div class="reminder-content">
          <div class="reminder-item-title">${escapeHtml(r.title)}</div>
          <div class="reminder-meta-row">
            ${metaItems.join('<span class="meta-dot">&bull;</span>')}
          </div>
        </div>
        <button class="delete-btn" data-id="${r.id}" type="button">Delete</button>
      `;

      item.querySelector(".delete-btn").addEventListener("click", async () => {
        await deleteReminder(r.id);
      });

      remindersList.appendChild(item);
    });
  }

  async function deleteReminder(id) {
    try {
      const res = await fetch(`/api/reminders/${id}`, { method: "DELETE" });
      if (res.ok) {
        await loadReminders();
      }
    } catch (err) {
      console.error("Delete error:", err);
    }
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return "";
    try {
      const parts = dateStr.split("-");
      if (parts.length === 3) {
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        return d.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        });
      }
    } catch (e) {}
    return dateStr;
  }

  function formatDisplayTime(timeStr) {
    if (!timeStr) return "";
    try {
      const [h, m] = timeStr.split(":");
      const hour = parseInt(h, 10);
      const ampm = hour >= 12 ? "PM" : "AM";
      const displayHour = hour % 12 || 12;
      return `${displayHour}:${m} ${ampm}`;
    } catch (e) {}
    return timeStr;
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }
});
