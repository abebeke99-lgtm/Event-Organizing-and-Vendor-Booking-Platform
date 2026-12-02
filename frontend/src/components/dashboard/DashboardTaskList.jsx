import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import apiClient from '../../api/axios.js';
import './DashboardTaskList.css';

function errorText(error) {
  return error.response?.data?.error || error.message || 'Dashboard tasks could not be updated.';
}

export default function DashboardTaskList({ endpoint, title = 'To-do list' }) {
  const [tasks, setTasks] = useState([]);
  const [taskTitle, setTaskTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get(endpoint);
      if (!Array.isArray(response.data?.data)) throw new Error('The task list returned an invalid response.');
      setTasks(response.data.data);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => { void loadTasks(); }, [loadTasks]);

  async function mutate(action) {
    setBusy(true);
    setError('');
    try {
      await action();
      await loadTasks();
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function addTask(event) {
    event.preventDefault();
    const titleValue = taskTitle.trim();
    if (!titleValue) return;
    await mutate(async () => {
      await apiClient.post(endpoint, { title: titleValue });
      setTaskTitle('');
    });
  }

  return <section className="panel dashboard-task-panel">
    <h3>{title}</h3>
    <form className="dashboard-task-form" onSubmit={addTask}>
      <label className="field"><span>Add a task</span><input value={taskTitle} maxLength={160} required onChange={(event) => setTaskTitle(event.target.value)} /></label>
      <button className="button" type="submit" disabled={busy || !taskTitle.trim()}>{busy ? 'Saving...' : 'Add task'}</button>
    </form>
    {error && <div className="alert error" role="alert">{error}<button className="dismiss" type="button" onClick={() => void loadTasks()}>Retry</button></div>}
    {loading ? <div className="loading" role="status">Loading tasks...</div> : tasks.length ? (
      <ul className="dashboard-task-items">{tasks.map((task) => <li key={task.id}>
        <label><input type="checkbox" checked={task.status === 'completed'} disabled={busy} onChange={(event) => void mutate(
          () => apiClient.patch(`${endpoint}/${task.id}`, { status: event.target.checked ? 'completed' : 'open' }),
        )} /><span className={task.status === 'completed' ? 'dashboard-task-completed' : ''}>{task.title}</span></label>
        <button className="icon-button" type="button" aria-label={`Delete task: ${task.title}`} disabled={busy} onClick={() => void mutate(
          () => apiClient.delete(`${endpoint}/${task.id}`),
        )}><Trash2 size={16}/></button>
      </li>)}</ul>
    ) : <p className="muted">No tasks yet.</p>}
  </section>;
}
