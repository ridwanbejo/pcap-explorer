import { set } from '../store'

export function ErrorDialog({ message }: { message: string }) {
  return (
    <div className="modal-backdrop" role="alertdialog" aria-label="Could not open file">
      <div className="modal error-modal">
        <h2>Could not open the capture</h2>
        <p>{message}</p>
        <button className="primary" autoFocus onClick={() => set({ error: null })}>
          OK
        </button>
      </div>
    </div>
  )
}
